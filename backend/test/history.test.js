// Step 5: workflow history and audit trail.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { holdLowRisk } from './gate.helper.js';

let restore;
before(async () => { restore = await holdLowRisk(); });
after(async () => { await restore?.(); });

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';
async function call(path, { method = 'GET', token, body, raw = false } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (raw) return { status: res.status, text: await res.text(), headers: res.headers };
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (e, p) => (await call('/auth/login', { method: 'POST', body: { email: e, password: p } })).json.data.token;

async function finishedRun(token, prompt) {
  const start = await call('/agent/runs', { method: 'POST', token, body: { prompt } });
  const id = start.json.data.id;
  for (let i = 0; i < 80; i++) {
    const r = (await call(`/agent/runs/${id}`, { token })).json.data;
    if (r.status !== 'running') break;
    await new Promise((x) => setTimeout(x, 250));
  }
  return id;
}

let ctx;
async function setup() {
  if (ctx) return ctx;
  const admin = await login('admin@example.com', 'Admin123!');
  const id = await finishedRun(admin, 'Find customers with delayed orders and send them an apology email');
  const pending = (await call(`/approvals?status=pending&runId=${id}&limit=100`, { token: admin })).json.data;
  assert.ok(pending.length > 0);
  // a human edits one, approves it, and rejects another with a reason
  const edit = await call(`/approvals/${pending[0].id}`, { method: 'PATCH', token: admin, body: { body: 'We are very sorry about the delay with your order.' } });
  assert.equal(edit.status, 200);
  await call(`/approvals/${pending[0].id}/comments`, { method: 'POST', token: admin, body: { body: 'Checked the wording.' } });
  ctx = { admin, id, first: pending[0], rest: pending.slice(1) };
  // Reject a second one when the run made more than one (how many depends on the data).
  ctx.rejected = false;
  if (pending[1]) ctx.rejected = (await call(`/approvals/${pending[1].id}/reject`, { method: 'POST', token: admin, body: { reason: 'Not needed' } })).status === 200;
  const mgr = await login('manager@example.com', 'Manager123!');
  await call(`/approvals/${pending[0].id}/approve`, { method: 'POST', token: mgr, body: {} });
  ctx.mgr = mgr;
  return ctx;
}

test('the history records who started the run and what was asked', async () => {
  const { admin, id } = await setup();
  const h = (await call(`/agent/history/${id}`, { token: admin })).json.data;
  assert.equal(h.run.startedBy, 'admin@example.com');
  assert.match(h.run.input, /delayed orders/);
  const first = h.timeline[0];
  assert.equal(first.key, 'run.started');
  assert.equal(first.actor, 'admin@example.com');
  assert.equal(first.details.input, h.run.input);
});

test('the timeline shows agents, tools with data sources, risk and every human step, in time order', async () => {
  const { admin, id, first } = await setup();
  const h = (await call(`/agent/history/${id}`, { token: admin })).json.data;
  const keys = h.timeline.map((e) => e.key);
  for (const k of ['run.started', 'event.plan.created', 'tool.call', 'approval.requested', 'approval.edited', 'note.comment', 'approval.approved']) assert.ok(keys.includes(k), k);
  const times = h.timeline.map((e) => e.at);
  assert.deepEqual([...times].sort(), times, 'sorted by time');
  const tool = h.timeline.find((e) => e.key === 'tool.call');
  assert.ok(tool.actor && tool.details.sources.length > 0, 'agent and data sources are recorded');
  const req = h.timeline.find((e) => e.key === 'approval.requested' && e.approvalId === first.id);
  assert.ok(['low', 'medium', 'high', 'critical'].includes(req.data.level));
  const done = h.timeline.find((e) => e.key === 'approval.approved' && e.approvalId === first.id);
  assert.equal(done.actor, 'manager@example.com');
  assert.equal(done.data.modified, true, 'the history says the action was modified before approval');
  const edit = h.timeline.find((e) => e.key === 'approval.edited');
  assert.ok(edit.details.original, 'the original is kept');
});

test('the summary counts agents, tools, data, approvals and what was executed', async () => {
  const { admin, id } = await setup();
  const { summary } = (await call(`/agent/history/${id}`, { token: admin })).json.data;
  for (const a of ['planner', 'research', 'execution']) assert.ok(summary.agents.includes(a), a);
  assert.ok(Object.keys(summary.tools).length > 0 && summary.dataSources.length > 0);
  assert.ok(summary.approvals.total >= 1 && summary.approvals.modified === 1);
  if (ctx.rejected) assert.ok(summary.approvals.rejected >= 1, 'a rejection is counted');
  assert.ok(summary.people.includes('admin@example.com') && summary.people.includes('manager@example.com'));
  assert.ok(summary.executed.emailsSent >= 1, 'the approved email was sent');
  assert.equal(typeof summary.errors, 'number');
  if (ctx.rejected) {
    const rej = (await call(`/agent/history/${id}`, { token: admin })).json.data.timeline.find((e) => e.key === 'approval.rejected');
    assert.equal(rej.data.reason, 'Not needed', 'the rejection reason is in the history');
  }
  // clean up the rest of the run
  const rest = (await call(`/approvals?status=pending&runId=${id}&limit=100`, { token: admin })).json.data;
  for (const r of rest) await call(`/approvals/${r.id}/reject`, { method: 'POST', token: admin, body: { reason: 'cleanup' } });
});

test('the run list can be searched and filtered, and is readable by every role', async () => {
  const { admin, id } = await setup();
  const viewer = await login('viewer@example.com', 'Viewer123!');
  const list = await call('/agent/history?q=admin%40example.com&limit=100', { token: viewer });
  assert.equal(list.status, 200);
  assert.ok(list.json.data.some((r) => r.id === id));
  assert.ok(list.json.data.every((r) => r.startedBy === 'admin@example.com'));
  const done = (await call('/agent/history?status=completed&limit=100', { token: admin })).json.data;
  assert.ok(done.every((r) => r.status === 'completed'));
  assert.equal((await call('/agent/history?status=nonsense', { token: admin })).status, 400);
  assert.equal((await call('/agent/history/00000000-0000-0000-0000-000000000000', { token: admin })).status, 404);
  assert.equal((await call(`/agent/history/${id}`)).status, 401);
});

test('a workflow run shows its workflow and version in the history', async () => {
  const admin = await login('admin@example.com', 'Admin123!');
  const t = (await call('/workflows/templates', { token: admin })).json.data.find((x) => x.key === 'customer_check');
  const wf = (await call('/workflows', { method: 'POST', token: admin, body: { name: 'History test', graph: t.graph } })).json.data;
  const run = (await call(`/workflows/${wf.id}/run`, { method: 'POST', token: admin })).json.data.run;
  await new Promise((x) => setTimeout(x, 1500));
  const h = (await call(`/agent/history/${run.id}`, { token: admin })).json.data;
  assert.equal(h.run.workflow.name, 'History test');
  assert.equal(h.run.startedBy, 'admin@example.com');
  assert.equal(h.timeline[0].data.workflow, 'History test');
  await call(`/workflows/${wf.id}`, { method: 'DELETE', token: admin });
});

test('audit log: admin only, filters, paging, and a CSV export that is itself recorded', async () => {
  const { admin, id } = await setup();
  const mgr = await login('manager@example.com', 'Manager123!');
  assert.equal((await call('/audit', { token: mgr })).status, 403);
  assert.equal((await call('/audit/export.csv', { token: mgr, raw: true })).status, 403);

  const byGroup = (await call('/audit?action=approval&limit=200', { token: admin })).json;
  assert.ok(byGroup.data.length > 0 && byGroup.data.every((r) => r.action.startsWith('approval.')));
  assert.ok(byGroup.pagination.total >= byGroup.data.length);
  const exact = (await call('/audit?action=approval.edited&limit=200', { token: admin })).json.data;
  assert.ok(exact.every((r) => r.action === 'approval.edited'));
  const byUser = (await call('/audit?user=manager%40&limit=200', { token: admin })).json.data;
  assert.ok(byUser.length > 0 && byUser.every((r) => r.userEmail.startsWith('manager@')));
  const byRun = (await call(`/audit?entityType=run&entityId=${id}`, { token: admin })).json.data;
  assert.ok(byRun.some((r) => r.action === 'run.created'));
  const today = new Date().toISOString().slice(0, 10);
  assert.ok((await call(`/audit?from=${today}&to=${today}&limit=5`, { token: admin })).json.data.length > 0);
  assert.equal((await call('/audit?from=yesterday', { token: admin })).status, 400);
  const p1 = (await call('/audit?limit=2&page=1', { token: admin })).json.data;
  const p2 = (await call('/audit?limit=2&page=2', { token: admin })).json.data;
  assert.ok(p1.length === 2 && p2.length === 2 && p1[0].id !== p2[0].id);

  const csv = await call('/audit/export.csv?action=approval', { token: admin, raw: true });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /audit-log\.csv/);
  assert.match(csv.text.replace(/^\uFEFF/, ''), /^time,user,action/); // fetch may hide the BOM; Excel needs it
  assert.ok(csv.text.includes('approval.'));
  const logged = (await call('/audit?action=audit.exported', { token: admin })).json.data;
  assert.ok(logged.length > 0, 'exporting the log is itself logged');
});