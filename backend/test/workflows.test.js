// Step 4: visual workflows. Validation, compiling, saving, running, and hard limits.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { holdLowRisk } from './gate.helper.js';
import { validateGraph, compileGraph } from '../src/workflows/graph.js';
import { TEMPLATES } from '../src/workflows/templates.js';

let restore;
before(async () => { restore = await holdLowRisk(); });
after(async () => { await restore?.(); });

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';
async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (e, p) => (await call('/auth/login', { method: 'POST', body: { email: e, password: p } })).json.data.token;
const tpl = (k) => structuredClone(TEMPLATES.find((t) => t.key === k).graph);
const keys = (v) => v.errors.map((e) => e.key);

test('all templates are valid', () => {
  for (const t of TEMPLATES) assert.equal(validateGraph(t.graph).ok, true, t.key);
});

test('safety rules on the diagram', () => {
  let g = tpl('unpaid_reminders');
  g.nodes = g.nodes.filter((n) => n.type !== 'approval');
  g.edges = g.edges.filter((e) => e.from !== 'p' && e.to !== 'p');
  g.edges.push({ id: 'r-s', from: 'r', fromPort: 'out', to: 's' });
  assert.ok(keys(validateGraph(g)).includes('send_needs_approval'), 'no sending without an approval step');

  g = tpl('late_orders');
  g.nodes.find((n) => n.id === 'a').params.discountPercent = 50;
  assert.ok(keys(validateGraph(g)).some((k) => k.startsWith('bad_params')), 'discount over 20% refused');

  g = tpl('late_orders');
  g.edges = g.edges.map((e) => (e.from === 'b' && e.fromPort === 'paid' ? { ...e, fromPort: 'unpaid' } : e));
  assert.ok(keys(validateGraph(g)).includes('port_used_twice'));

  g = tpl('late_orders');
  g.edges.push({ id: 'loop', from: 's', fromPort: 'out', to: 'a' });
  assert.ok(validateGraph(g).errors.length > 0, 'loops and double outputs are refused');

  g = tpl('late_orders');
  g.nodes = g.nodes.filter((n) => n.id !== 'c');
  g.edges = g.edges.filter((e) => e.from !== 'c' && e.to !== 'c');
  g.edges.push({ id: 'f-b', from: 'f', fromPort: 'out', to: 'b' });
  assert.ok(keys(validateGraph(g)).includes('needs_payment_check'));
});

test('compiling gives a request, a plan and hard limits', () => {
  const c = compileGraph(validateGraph(tpl('late_orders')).graph, 'Late');
  assert.match(c.prompt, /delayed more than 48 hours/);
  assert.match(c.prompt, /10% discount for VIP/);
  assert.deepEqual(c.plan.limits.allowedTools.sort(), ['draft_apology_email', 'issue_discount', 'send_email']);
  assert.equal(c.plan.limits.maxDiscount, 10);
  const q = compileGraph(validateGraph(tpl('customer_check')).graph);
  assert.equal(q.plan.requiresExecution, false);
  assert.deepEqual(q.plan.limits.allowedTools, []);
});

test('roles: viewers cannot design, reviewers cannot design but can run', async () => {
  const [a, r, v] = await Promise.all([login('admin@example.com', 'Admin123!'), login('reviewer@example.com', 'Reviewer123!'), login('viewer@example.com', 'Viewer123!')]);
  const body = { name: 'Role test', graph: tpl('customer_check') };
  assert.equal((await call('/workflows', { method: 'POST', token: v, body })).status, 403);
  assert.equal((await call('/workflows', { method: 'POST', token: r, body })).status, 403);
  assert.equal((await call('/workflows', { token: v })).status, 200);
  const made = await call('/workflows', { method: 'POST', token: a, body });
  assert.equal(made.status, 201);
  const id = made.json.data.id;
  assert.equal((await call(`/workflows/${id}/run`, { method: 'POST', token: v })).status, 403);
  assert.equal((await call(`/workflows/${id}`, { method: 'DELETE', token: r })).status, 403);
  assert.equal((await call(`/workflows/${id}`, { method: 'DELETE', token: a })).status, 200);
});

test('save, edit (version goes up), run: approvals are still required, limits hold', async () => {
  const a = await login('admin@example.com', 'Admin123!');
  const made = (await call('/workflows', { method: 'POST', token: a, body: { name: 'Late test', graph: tpl('late_orders') } })).json.data;
  assert.equal(made.version, 1);
  const edited = (await call(`/workflows/${made.id}`, { method: 'PUT', token: a, body: { description: 'changed' } })).json.data;
  assert.equal(edited.version, 2);

  const bad = structuredClone(made.graph);
  bad.nodes = bad.nodes.filter((n) => n.type !== 'approval');
  bad.edges = bad.edges.filter((e) => e.from !== 'p' && e.to !== 'p');
  bad.edges.push({ id: 'a-s', from: 'a', fromPort: 'out', to: 's' });
  const draft = await call('/workflows', { method: 'POST', token: a, body: { name: 'Unsafe draft', graph: bad } });
  assert.equal(draft.status, 201, 'unfinished diagrams can be saved');
  assert.equal((await call(`/workflows/${draft.json.data.id}/run`, { method: 'POST', token: a })).status, 400, 'but cannot run');
  await call(`/workflows/${draft.json.data.id}`, { method: 'DELETE', token: a });

  const run = await call(`/workflows/${made.id}/run`, { method: 'POST', token: a });
  assert.equal(run.status, 202);
  const runId = run.json.data.run.id;
  let r;
  for (let i = 0; i < 80; i++) {
    r = (await call(`/agent/runs/${runId}`, { token: a })).json.data;
    if (r.status !== 'running') break;
    await new Promise((x) => setTimeout(x, 250));
  }
  assert.ok(['awaiting_approval', 'completed'].includes(r.status), r.status);
  const trace = (await call(`/agent/runs/${runId}/trace`, { token: a })).json.data;
  assert.equal(trace.run.plan.fromWorkflow, true);
  assert.ok(trace.events.some((e) => e.event === 'plan.created' && e.details?.fromWorkflow));
  const sent = trace.steps.filter((s) => s.tool === 'send_email' && s.status === 'success');
  assert.equal(sent.length, 0, 'nothing is sent before a person approves');
  const pending = (await call(`/approvals?status=pending&runId=${runId}&limit=100`, { token: a })).json.data;
  for (const p of pending) await call(`/approvals/${p.id}/reject`, { method: 'POST', token: a, body: { reason: 'cleanup' } });
  const list = (await call('/workflows', { token: a })).json.data;
  assert.ok(list.find((w) => w.id === made.id).runCount >= 1);
  await call(`/workflows/${made.id}`, { method: 'DELETE', token: a });
});