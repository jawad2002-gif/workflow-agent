// Step 13: one real business story from start to finish. See docs/SCENARIO.md.
// A VIP customer's order is days late. A manager asks the agents to deal with it; the agents find
// the order, draft an apology and ask for a discount; people decide; everything is on record.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { holdLowRisk } from './gate.helper.js';
import { pool, query } from '../src/db/pool.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';
const stamp = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let restoreGate;
let customerId;
let runId;

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (email, password) => (await call('/auth/login', { method: 'POST', body: { email, password } })).json.data.token;
const tokens = {};

before(async () => {
  restoreGate = await holdLowRisk(); // every action waits for a person, as in a strict company
  tokens.manager = await login('manager@example.com', 'Manager123!');
  tokens.admin = await login('admin@example.com', 'Admin123!');
  tokens.reviewer = await login('reviewer@example.com', 'Reviewer123!');
  tokens.viewer = await login('viewer@example.com', 'Viewer123!');
  // The customer from the story: a VIP whose paid order has been stuck for months.
  const c = await query(`INSERT INTO customers (name, email, tier) VALUES ($1, $2, 'vip') RETURNING id`, [`Scenario Customer ${stamp}`, `scenario-${stamp}@example.com`]);
  customerId = c.rows[0].id;
  const o = await query(`INSERT INTO orders (customer_id, status, total_amount, created_at, updated_at) VALUES ($1, 'processing', 480.00, now() - interval '400 days', now() - interval '400 days') RETURNING id`, [customerId]);
  await query(`INSERT INTO payments (order_id, status, amount, paid_at) VALUES ($1, 'paid', 480.00, now() - interval '399 days')`, [o.rows[0].id]);
});

after(async () => {
  await restoreGate?.();
  if (runId) await query('DELETE FROM agent_runs WHERE id = $1', [runId]);
  await query('DELETE FROM customers WHERE id = $1', [customerId]);
  await pool.end();
});

async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(250); }
  throw new Error('timed out waiting');
}

test('1. a manager asks the agents to handle late orders', async () => {
  const start = await call('/agent/runs', { method: 'POST', token: tokens.manager, body: { prompt: 'Check orders delayed more than 48 hours, verify payment status, and draft apologies with a 10% discount for VIP customers only.' } });
  assert.equal(start.status, 202);
  runId = start.json.data.id;
  const run = await waitFor(async () => { const r = (await call(`/agent/runs/${runId}`, { token: tokens.manager })).json.data; return ['awaiting_approval', 'completed', 'failed'].includes(r.status) ? r : null; });
  assert.equal(run.status, 'awaiting_approval', 'the agents must stop and wait for people');
});

test('2. the agents did real research, in order, and the plan is on record', async () => {
  const trace = (await call(`/agent/runs/${runId}/trace`, { token: tokens.manager })).json.data;
  const tools = trace.steps.map((s) => s.toolName);
  assert.ok(tools.includes('get_delayed_orders'));
  assert.ok(tools.includes('draft_apology_email'));
  const events = (await query('SELECT event FROM agent_events WHERE run_id = $1 ORDER BY id', [runId])).rows.map((r) => r.event);
  for (const e of ['plan.created', 'research.started', 'research.done', 'analysis.done', 'execution.started', 'execution.paused']) assert.ok(events.includes(e), `missing event ${e}`);
  assert.ok(events.indexOf('research.done') < events.indexOf('execution.started'));
});

test('3. a viewer cannot decide; the pending request for our customer shows risk and a plain description', async () => {
  const pending = (await call(`/approvals?status=pending&runId=${runId}`, { token: tokens.manager })).json.data;
  const list = pending.approvals ?? pending;
  const ours = list.filter((a) => JSON.stringify(a).includes(customerId) || JSON.stringify(a).includes(`Scenario Customer ${stamp}`));
  assert.ok(ours.length >= 1, 'the story customer has at least one request waiting');
  assert.ok(ours.every((a) => a.risk?.level && a.payload?.description));
  const denied = await call(`/approvals/${ours[0].id}/approve`, { method: 'POST', token: tokens.viewer, body: {} });
  assert.equal(denied.status, 403);
  assert.equal((await query('SELECT count(*)::int AS n FROM discount_codes WHERE customer_id = $1', [customerId])).rows[0].n, 0);
});

test('4. people decide: the story customer is approved, every other request in the run is rejected', async () => {
  const decideAll = async () => {
    const list = ((await call(`/approvals?status=pending&runId=${runId}`, { token: tokens.admin })).json.data);
    const items = list.approvals ?? list;
    for (const a of items) {
      const mine = JSON.stringify(a).includes(customerId) || JSON.stringify(a).includes(`Scenario Customer ${stamp}`);
      if (mine) {
        // Strict rules may need a second person: try the manager, then the admin.
        let r = await call(`/approvals/${a.id}/approve`, { method: 'POST', token: tokens.manager, body: {} });
        if (r.status === 200 && r.json.data.decision === 'vote_recorded') r = await call(`/approvals/${a.id}/approve`, { method: 'POST', token: tokens.admin, body: {} });
        assert.ok([200, 403].includes(r.status), JSON.stringify(r.json));
        if (r.status === 403) await call(`/approvals/${a.id}/approve`, { method: 'POST', token: tokens.admin, body: {} });
      } else {
        await call(`/approvals/${a.id}/reject`, { method: 'POST', token: tokens.admin, body: { reason: 'Scenario: not part of this story' } });
      }
    }
    return items.length;
  };
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    await decideAll();
    const st = (await call(`/agent/runs/${runId}`, { token: tokens.admin })).json.data.status;
    if (st === 'completed' || st === 'failed') break;
    await sleep(300);
  }
  const final = (await call(`/agent/runs/${runId}`, { token: tokens.admin })).json.data;
  assert.equal(final.status, 'completed');
});

test('5. the result is what the approvals said, and every step is on record', async () => {
  const codes = (await query('SELECT percent FROM discount_codes WHERE customer_id = $1', [customerId])).rows;
  assert.equal(codes.length, 1);
  assert.equal(codes[0].percent, 10);
  const sent = (await query(`SELECT status FROM email_outbox WHERE customer_id = $1`, [customerId])).rows;
  assert.ok(sent.length >= 1);
  // Nothing was issued for anybody else.
  assert.equal((await query('SELECT count(*)::int AS n FROM discount_codes WHERE run_id = $1 AND customer_id <> $2', [runId, customerId])).rows[0].n, 0);
  const audit = (await query(`SELECT action, user_email FROM audit_log WHERE details->>'runId' = $1 OR entity_id = $1`, [runId])).rows;
  assert.ok(audit.some((a) => a.action === 'approval.approved' && a.user_email));
  assert.ok(audit.some((a) => a.action === 'approval.rejected'));
  const run = (await query('SELECT review, summary FROM agent_runs WHERE id = $1', [runId])).rows[0];
  assert.ok(run.review?.verdict, 'the reviewer agent wrote a verdict');
  assert.ok(run.summary && run.summary.length > 10);
});