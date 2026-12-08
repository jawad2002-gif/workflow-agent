// Step 3: risk-based approval. Low risk runs automatically, high needs a manager,
// critical needs two different people including a manager. Rules are admin-only and have safety limits.
// Creates its own test customers so the existing guardrails (one discount per 30 days) do not interfere.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { query, pool } from '../src/db/pool.js';
import { runTool } from '../src/tools/runner.js';
import { progressOf, checkCanAct } from '../src/agent/routing.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/api\/?$/, '') + '/api';
const tag = Date.now().toString(36);

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (email, password) => (await call('/auth/login', { method: 'POST', body: { email, password } })).json.data.token;

let admin, manager, reviewer, savedRules;
const DEFAULTS = {
  low: { autoApprove: true, approvalsNeeded: 1, minRole: 'reviewer', needsManager: false },
  medium: { autoApprove: false, approvalsNeeded: 1, minRole: 'reviewer', needsManager: false },
  high: { autoApprove: false, approvalsNeeded: 1, minRole: 'manager', needsManager: true },
  critical: { autoApprove: false, approvalsNeeded: 2, minRole: 'reviewer', needsManager: true },
};

before(async () => {
  [admin, manager, reviewer] = await Promise.all([
    login('admin@example.com', 'Admin123!'),
    login('manager@example.com', 'Manager123!'),
    login('reviewer@example.com', 'Reviewer123!'),
  ]);
  savedRules = (await call('/policy', { token: admin })).json.data;
  // Start from the default rules.
  for (const [level, rule] of Object.entries(DEFAULTS)) await call(`/policy/${level}`, { method: 'PUT', token: admin, body: rule });
});

after(async () => {
  for (const r of savedRules) {
    const { level, autoApprove, approvalsNeeded, minRole, needsManager } = r;
    await call(`/policy/${level}`, { method: 'PUT', token: admin, body: { autoApprove, approvalsNeeded, minRole, needsManager } });
  }
  await pool.end();
});

async function newRun(label) {
  const { rows } = await query(
    `INSERT INTO agent_runs (prompt, messages, provider, phase, status)
     VALUES ($1, '[]', 'mock', 'execution', 'awaiting_approval') RETURNING id`,
    [`[test] ${label}`],
  );
  return rows[0].id;
}
async function newCustomer(tier) {
  const n = Math.random().toString(36).slice(2, 8);
  const { rows } = await query(
    `INSERT INTO customers (name, email, tier) VALUES ($1, $2, $3) RETURNING id, email`,
    [`Test ${tier} ${n}`, `rt-${tag}-${n}@example.com`, tier],
  );
  return rows[0];
}
// A draft email; the send is what needs approval.
async function sendEmail(label, { tier = 'standard', reminder = false, body = 'Sorry for the trouble with your order.' } = {}) {
  const runId = await newRun(label);
  const c = await newCustomer(tier);
  const { rows } = await query(
    `INSERT INTO email_outbox (run_id, customer_id, to_email, subject, body) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [runId, c.id, c.email, reminder ? 'Payment reminder for your order' : 'We are sorry about your order', body],
  );
  return runTool(runId, 'send_email', { emailId: rows[0].id }, { agent: 'execution' });
}
async function discount(label, percent, { prior = false } = {}) {
  const runId = await newRun(label);
  const c = await newCustomer('vip');
  if (prior) {
    await query(
      `INSERT INTO discount_codes (customer_id, code, percent, reason, expires_at, created_at)
       VALUES ($1, $2, 5, 'old', now() - interval '10 days', now() - interval '60 days')`,
      [c.id, `OLD-${tag}-${Math.random().toString(36).slice(2, 6)}`],
    );
  }
  return runTool(runId, 'issue_discount', { customerId: c.id, percent, reason: 'Late order apology' }, { agent: 'execution' });
}
const approve = (id, token) => call(`/approvals/${id}/approve`, { method: 'POST', token, body: {} });
const getApproval = async (id) => (await call(`/approvals/${id}`, { token: admin })).json.data;

test('progress and permission rules (unit)', () => {
  const critical = DEFAULTS.critical;
  const rv = { email: 'r@x', role: 'reviewer' };
  const mg = { email: 'm@x', role: 'manager' };
  assert.deepEqual(
    { complete: progressOf(critical, []).complete, needed: progressOf(critical, []).needed },
    { complete: false, needed: 2 },
  );
  assert.equal(progressOf(critical, [{ user_email: 'a', role: 'reviewer' }, { user_email: 'b', role: 'reviewer' }]).complete, false, 'no manager yet');
  assert.equal(progressOf(critical, [{ user_email: 'a', role: 'reviewer' }, { user_email: 'b', role: 'manager' }]).complete, true);
  assert.throws(() => checkCanAct(rv, DEFAULTS.high, [], true), /manager/);
  assert.doesNotThrow(() => checkCanAct(mg, DEFAULTS.high, [], true));
  assert.throws(() => checkCanAct(rv, critical, [{ user_email: 'r@x', role: 'reviewer' }], true), /already approved/);
  assert.throws(() => checkCanAct({ email: 'r2@x', role: 'reviewer' }, critical, [{ user_email: 'r@x', role: 'reviewer' }], true), /manager/);
});

test('low risk runs automatically and is still recorded and audited', async () => {
  const r = await sendEmail('low');
  assert.equal(r.status, 'success', 'no human needed');
  assert.match(r.output.approval, /auto/);
  const { rows } = await query(
    `SELECT a.id, a.status, a.decided_by, a.auto_approved, a.risk->>'level' AS level, s.status AS step
       FROM approvals a JOIN agent_steps s ON s.id = a.step_id WHERE s.id = $1`,
    [r.id],
  );
  assert.equal(rows[0].level, 'low');
  assert.equal(rows[0].status, 'approved');
  assert.equal(rows[0].decided_by, 'policy:auto');
  assert.equal(rows[0].auto_approved, true);
  const audit = await query(`SELECT 1 FROM audit_log WHERE action = 'approval.auto_approved' AND entity_id = $1`, [rows[0].id]);
  assert.equal(audit.rowCount, 1);
});

test('turning automatic approval off makes low risk wait for a person', async () => {
  await call('/policy/low', { method: 'PUT', token: admin, body: { autoApprove: false } });
  try {
    const r = await sendEmail('low-off');
    assert.equal(r.status, 'pending_approval');
    const a = await getApproval(r.approvalId);
    assert.equal(a.policy.autoApprove, false);
    assert.equal((await approve(a.id, reviewer)).status, 200);
  } finally {
    await call('/policy/low', { method: 'PUT', token: admin, body: { autoApprove: true } });
  }
});

test('medium risk: one reviewer is enough', async () => {
  const r = await sendEmail('medium', { reminder: true });
  assert.equal(r.status, 'pending_approval');
  const a = await getApproval(r.approvalId);
  assert.equal(a.risk.level, 'medium');
  const res = await approve(a.id, reviewer);
  assert.equal(res.status, 200);
  assert.equal(res.json.data.decision, 'approved');
});

test('high risk: a reviewer is refused, a manager approves', async () => {
  const r = await discount('high', 12);
  const a = await getApproval(r.approvalId);
  assert.equal(a.risk.level, 'high');
  assert.equal(a.policy.minRole, 'manager');
  const refused = await approve(a.id, reviewer);
  assert.equal(refused.status, 403);
  assert.equal(refused.json.error.code, 'NEEDS_MANAGER');
  assert.equal((await call(`/approvals/${a.id}/reject`, { method: 'POST', token: reviewer, body: { reason: 'no' } })).status, 403, 'nor reject it');
  const ok = await approve(a.id, manager);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.decision, 'approved');
  assert.equal((await getApproval(a.id)).status, 'approved');
});

test('critical risk: two different people including a manager; nothing runs before that', async () => {
  const r = await discount('critical', 20, { prior: true });
  const a = await getApproval(r.approvalId);
  assert.equal(a.risk.level, 'critical');
  assert.equal(a.policy.approvalsNeeded, 2);

  const first = await approve(a.id, reviewer);
  assert.equal(first.json.data.decision, 'vote_recorded');
  assert.equal(first.json.data.progress.approved, 1);
  const mid = await getApproval(a.id);
  assert.equal(mid.status, 'pending', 'still waiting');
  const codes = await query(`SELECT count(*)::int AS n FROM discount_codes WHERE customer_id = $1 AND percent = 20`, [a.payload.input.customerId]);
  assert.equal(codes.rows[0].n, 0, 'no discount yet');

  assert.equal((await approve(a.id, reviewer)).json.error.code, 'ALREADY_VOTED');
  const done = await approve(a.id, manager);
  assert.equal(done.json.data.decision, 'approved');
  const after = await getApproval(a.id);
  assert.equal(after.status, 'approved');
  assert.equal(after.progress.voters.length, 2);
  const issued = await query(`SELECT count(*)::int AS n FROM discount_codes WHERE customer_id = $1 AND percent = 20`, [a.payload.input.customerId]);
  assert.equal(issued.rows[0].n, 1, 'issued exactly once, after the second approval');
});

test('editing a pending action re-applies the rule and clears earlier approvals', async () => {
  const r = await discount('edit', 20, { prior: true });
  const id = r.approvalId;
  await approve(id, reviewer); // 1 of 2
  const edited = await call(`/approvals/${id}`, { method: 'PATCH', token: manager, body: { percent: 5 } });
  assert.equal(edited.status, 200);
  assert.notEqual(edited.json.data.risk.level, 'critical');
  assert.equal(edited.json.data.progress.approved, 0, 'votes for the old version do not count');
  assert.equal(edited.json.data.policy.autoApprove, false, 'an edited action is never automatic');
  assert.equal((await call(`/approvals/${id}`, { method: 'PATCH', token: reviewer, body: { percent: 20 } })).status, 200);
  const crit = await getApproval(id);
  assert.equal(crit.risk.level, 'critical');
  await call(`/approvals/${id}/reject`, { method: 'POST', token: manager, body: { reason: 'cleanup' } });
});

test('rules: admin only, with safety limits, and audited', async () => {
  assert.equal((await call('/policy', { token: reviewer })).status, 200, 'everyone can read the rules');
  assert.equal((await call('/policy/medium', { method: 'PUT', token: manager, body: { approvalsNeeded: 2 } })).status, 403);
  const weak = await call('/policy/critical', { method: 'PUT', token: admin, body: { approvalsNeeded: 1 } });
  assert.equal(weak.status, 400);
  assert.equal(weak.json.error.code, 'POLICY_TOO_WEAK');
  assert.equal((await call('/policy/high', { method: 'PUT', token: admin, body: { autoApprove: true } })).status, 400);
  assert.equal((await call('/policy/medium', { method: 'PUT', token: admin, body: { hack: true } })).status, 400);
  const ok = await call('/policy/medium', { method: 'PUT', token: admin, body: { approvalsNeeded: 2 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.updatedBy, 'admin@example.com');
  await call('/policy/medium', { method: 'PUT', token: admin, body: { approvalsNeeded: 1 } });
  const audit = (await call('/audit', { token: admin })).json.data;
  assert.ok(audit.some((x) => x.action === 'policy.updated' && x.entityId === 'medium'));
});
