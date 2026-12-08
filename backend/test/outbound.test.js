// Step 14: agents sending to an outside system (a webhook). Everything about it must be safe:
// admin opt-in, a person approves each request, signed and idempotent, retried only when that helps,
// blocked from private addresses, and every attempt on record.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { sendToIntegration, signBody, checkSendTarget, listDeliveries } from '../src/services/integrations.service.js';
import { getTool } from '../src/tools/registry.js';
import { assessRisk } from '../src/agent/risk.js';
import { agentForTool } from '../src/agent/agents.js';
import { checkRunLimits, DEFAULT_LIMITS } from '../src/guardrails/policy.js';
import { pool, query } from '../src/db/pool.js';
import { holdLowRisk } from './gate.helper.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';
const stamp = Date.now();
const pub = async () => [{ address: '93.184.216.34' }];
const sleeps = [];
const noWait = async (ms) => { sleeps.push(ms); };
const respond = (status, body = 'ok') => async () => new Response(body, { status });
let restoreGate;
const tokens = {};
const created = [];

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (email, password) => (await call('/auth/login', { method: 'POST', body: { email, password } })).json.data.token;

async function integration({ writable = true, enabled = true, service = null, url = 'https://hooks.example.com/v1' } = {}) {
  const name = `wh-${stamp}-${created.length}`;
  const { rows } = await query(`INSERT INTO integrations (name, base_url, service, enabled, allow_write) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [name, url, service, enabled, writable]);
  created.push(rows[0].id);
  return name;
}

before(async () => {
  restoreGate = await holdLowRisk();
  tokens.admin = await login('admin@example.com', 'Admin123!');
  tokens.manager = await login('manager@example.com', 'Manager123!');
  tokens.viewer = await login('viewer@example.com', 'Viewer123!');
});
after(async () => {
  await restoreGate?.();
  await query('DELETE FROM integration_deliveries WHERE integration LIKE $1', [`wh-${stamp}-%`]);
  await query('DELETE FROM agent_runs WHERE prompt LIKE $1', [`%wh-${stamp}-%`]);
  await query('DELETE FROM integrations WHERE name LIKE $1', [`wh-${stamp}-%`]);
  await pool.end();
});

// ---------- the request itself ----------
test('signature: the receiver can verify the body, and a changed body or old timestamp does not verify', () => {
  const body = '{"event":"order.escalated"}';
  const sig = signBody('secret-1', '1700000000', body);
  assert.match(sig, /^sha256=[0-9a-f]{64}$/);
  const expected = `sha256=${crypto.createHmac('sha256', 'secret-1').update(`1700000000.${body}`).digest('hex')}`;
  assert.equal(sig, expected);
  assert.notEqual(signBody('secret-1', '1700000000', `${body} `), sig);
  assert.notEqual(signBody('secret-1', '1700000001', body), sig);
  assert.notEqual(signBody('secret-2', '1700000000', body), sig);
});

test('a send: POST with JSON, event, idempotency key and signature; the delivery is logged; a repeat sends nothing', async () => {
  const service = `wh-${stamp}-svc`;
  assert.equal((await call('/access/api-keys', { method: 'POST', token: tokens.admin, body: { service, name: 'webhook test', secret: 'whsec-test-123456' } })).status, 201);
  const name = await integration({ service });
  let seen; let calls = 0;
  const fetchOk = async (url, opts) => { calls++; seen = { url: String(url), opts }; return new Response('{"received":true}', { status: 200 }); };
  const key = `k-${stamp}-1`;
  const r = await sendToIntegration({ name, path: '/events', event: 'order.escalated', data: { orderId: 'A1', total: 25.5 }, idempotencyKey: key, runId: null }, { lookup: pub, fetch: fetchOk, now: () => new Date('2026-01-01T00:00:00Z') });
  assert.equal(r.status, 200);
  assert.equal(r.alreadySent, false);
  assert.equal(seen.url, 'https://hooks.example.com/v1/events');
  assert.equal(seen.opts.method, 'POST');
  assert.equal(seen.opts.redirect, 'manual');
  assert.equal(seen.opts.headers['Content-Type'], 'application/json');
  assert.equal(seen.opts.headers['X-Event'], 'order.escalated');
  assert.equal(seen.opts.headers['Idempotency-Key'], key);
  assert.equal(seen.opts.headers.Authorization, 'Bearer whsec-test-123456');
  const body = JSON.parse(seen.opts.body);
  assert.deepEqual(body.data, { orderId: 'A1', total: 25.5 });
  assert.equal(body.idempotencyKey, key);
  // the receiver checks the signature with the shared secret
  assert.equal(seen.opts.headers['X-Signature'], signBody('whsec-test-123456', seen.opts.headers['X-Timestamp'], seen.opts.body));
  const row = (await query('SELECT status, http_status, attempts, payload FROM integration_deliveries WHERE idempotency_key = $1', [key])).rows[0];
  assert.equal(row.status, 'sent');
  assert.equal(row.attempts, 1);
  // same key again: recognised, nothing is sent
  const again = await sendToIntegration({ name, path: '/events', event: 'order.escalated', data: { orderId: 'A1' }, idempotencyKey: key }, { lookup: pub, fetch: fetchOk });
  assert.equal(again.alreadySent, true);
  assert.equal(calls, 1);
  // the key is never shown in the log
  assert.ok(!JSON.stringify(await listDeliveries(5)).includes('whsec-test-123456'));
});

test('retries: temporary problems are retried with growing waits; a 4xx answer is not', async () => {
  const name = await integration();
  const seq = [500, 503, 200];
  let n = 0;
  sleeps.length = 0;
  const flaky = async () => new Response('x', { status: seq[n++] });
  const ok = await sendToIntegration({ name, event: 'order.updated', data: {}, idempotencyKey: `k-${stamp}-r1` }, { lookup: pub, fetch: flaky, sleep: noWait });
  assert.equal(ok.attempts, 3);
  assert.deepEqual(sleeps, [300, 600]);

  let calls = 0;
  await assert.rejects(sendToIntegration({ name, event: 'order.updated', data: {}, idempotencyKey: `k-${stamp}-r2` }, { lookup: pub, fetch: async () => { calls++; return new Response('bad', { status: 400 }); }, sleep: noWait }), (e) => e.code === 'WEBHOOK_FAILED' && /400/.test(e.message));
  assert.equal(calls, 1);

  calls = 0;
  await assert.rejects(sendToIntegration({ name, event: 'order.updated', data: {}, idempotencyKey: `k-${stamp}-r3` }, { lookup: pub, fetch: async () => { calls++; throw new TypeError('fetch failed'); }, sleep: noWait }), (e) => e.code === 'WEBHOOK_FAILED' && /could not be reached/.test(e.message) && /3 times/.test(e.message));
  assert.equal(calls, 3);
  const failed = (await query(`SELECT status, attempts, error FROM integration_deliveries WHERE idempotency_key = $1`, [`k-${stamp}-r3`])).rows[0];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.attempts, 3);

  const timeoutErr = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  await assert.rejects(sendToIntegration({ name, event: 'order.updated', data: {}, idempotencyKey: `k-${stamp}-r4` }, { lookup: pub, fetch: async () => { throw timeoutErr; }, sleep: noWait }), /did not answer in time/);

  // a failed send can be tried again with the same key, and then it is recorded as sent
  const later = await sendToIntegration({ name, event: 'order.updated', data: {}, idempotencyKey: `k-${stamp}-r3` }, { lookup: pub, fetch: respond(200), sleep: noWait });
  assert.equal(later.alreadySent, false);
  assert.equal((await query(`SELECT status FROM integration_deliveries WHERE idempotency_key = $1`, [`k-${stamp}-r3`])).rows[0].status, 'sent');
});

test('safety: redirects, private addresses, read-only or switched-off systems, and big bodies are refused', async () => {
  const name = await integration();
  let calls = 0;
  const counting = async () => { calls++; return new Response('ok'); };
  await assert.rejects(sendToIntegration({ name, event: 'a.b', data: {}, idempotencyKey: `k-${stamp}-s1` }, { lookup: pub, fetch: async () => new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } }), sleep: noWait }), /redirect/);
  await assert.rejects(sendToIntegration({ name, event: 'a.b', data: {}, idempotencyKey: `k-${stamp}-s2` }, { lookup: async () => [{ address: '10.0.0.5' }], fetch: counting }), (e) => e.code === 'BLOCKED_ADDRESS');
  await assert.rejects(sendToIntegration({ name, event: 'a.b', data: {}, idempotencyKey: `k-${stamp}-s3` }, { lookup: async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }], fetch: counting }), (e) => e.code === 'BLOCKED_ADDRESS');
  const readOnly = await integration({ writable: false });
  await assert.rejects(sendToIntegration({ name: readOnly, event: 'a.b', data: {}, idempotencyKey: `k-${stamp}-s4` }, { lookup: pub, fetch: counting }), (e) => e.code === 'INTEGRATION_READ_ONLY');
  const off = await integration({ enabled: false });
  await assert.rejects(sendToIntegration({ name: off, event: 'a.b', data: {}, idempotencyKey: `k-${stamp}-s5` }, { lookup: pub, fetch: counting }), (e) => e.code === 'INTEGRATION_OFF');
  await assert.rejects(sendToIntegration({ name: 'nope', event: 'a.b', data: {} }, { lookup: pub, fetch: counting }), (e) => e.code === 'INTEGRATION_NOT_FOUND');
  await assert.rejects(sendToIntegration({ name, event: 'a.b', data: { big: 'x'.repeat(30000) }, idempotencyKey: `k-${stamp}-s6` }, { lookup: pub, fetch: counting }), (e) => e.code === 'PAYLOAD_TOO_BIG');
  for (const path of ['events', '//evil.com', '/a/../b', '/a?x=1', '/a b', '/a@b']) await assert.rejects(checkSendTarget(name, path), (e) => e.code === 'BAD_PATH', path);
  assert.equal(calls, 0, 'nothing was ever sent in these cases');
});

// ---------- the tool ----------
test('the tool: belongs to the execution agent, needs approval, and checks its input strictly', async () => {
  const tool = getTool('send_to_system');
  assert.equal(tool.requiresApproval, true);
  assert.equal(agentForTool('send_to_system'), 'execution');
  const good = { system: 'crm', event: 'order.escalated', data: { orderId: 'A1', vip: true, note: null }, reason: 'Late VIP order' };
  assert.ok(tool.inputSchema.safeParse(good).success);
  for (const bad of [
    { ...good, event: 'Order Escalated' },
    { ...good, event: 'x' },
    { ...good, data: { nested: { a: 1 } } },
    { ...good, data: { list: [1, 2] } },
    { ...good, data: { 'bad key!': 1 } },
    { ...good, data: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`f${i}`, i])) },
    { ...good, data: { long: 'x'.repeat(501) } },
    { ...good, reason: '' },
    { ...good, url: 'https://evil.example' },
  ]) assert.equal(tool.inputSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 80));
  await assert.rejects(tool.precheck({ ...good, system: 'no-such-system' }), (e) => e.code === 'INTEGRATION_NOT_FOUND');
});

test('risk: an ordinary send is medium, money or deleting events are high, and each reason is explained', async () => {
  const name = await integration();
  const plain = await assessRisk('send_to_system', { system: name, event: 'order.escalated', data: { orderId: 'A1' } });
  assert.equal(plain.level, 'medium');
  assert.ok(plain.reasons.some((r) => r.key === 'external_write'));
  assert.ok(plain.reasons.some((r) => r.key === 'first_send'));
  const refund = await assessRisk('send_to_system', { system: name, event: 'order.refund_requested', data: { amount: 2500 } });
  assert.equal(refund.level, 'high');
  assert.ok(refund.reasons.some((r) => r.key === 'sensitive_event'));
  assert.ok(refund.reasons.some((r) => r.key === 'large_amount'));
});

test('guardrail: at most 5 sends can be requested in one run', () => {
  const counts = { total: 10, send_email: 0, issue_discount: 0, send_to_system: DEFAULT_LIMITS.maxSendsPerRun };
  assert.equal(checkRunLimits({ toolName: 'send_to_system', counts, limits: DEFAULT_LIMITS })?.code, 'GUARDRAIL_SEND_LIMIT');
  assert.equal(checkRunLimits({ toolName: 'send_to_system', counts: { ...counts, send_to_system: 4 }, limits: DEFAULT_LIMITS }), null);
});

// ---------- the whole path through the API ----------
test('admin switch: only administrators allow sending, and it is audited; everyone signed in can read the log', async () => {
  const name = await integration({ writable: false });
  const id = (await query('SELECT id FROM integrations WHERE name = $1', [name])).rows[0].id;
  assert.equal((await call(`/ops/integrations/${id}`, { method: 'PATCH', token: tokens.manager, body: { allowWrite: true } })).status, 403);
  assert.equal((await call(`/ops/integrations/${id}`, { method: 'PATCH', token: tokens.viewer, body: { allowWrite: true } })).status, 403);
  const on = await call(`/ops/integrations/${id}`, { method: 'PATCH', token: tokens.admin, body: { allowWrite: true } });
  assert.equal(on.status, 200);
  assert.equal(on.json.data.allowWrite, true);
  assert.equal((await call(`/ops/integrations/${id}`, { method: 'PATCH', token: tokens.admin, body: {} })).status, 400);
  const audit = await query(`SELECT 1 FROM audit_log WHERE action = 'ops.integration_write_toggled' AND entity_id = $1`, [String(id)]);
  assert.equal(audit.rows.length, 1);
  assert.equal((await call('/ops/integrations/deliveries', { token: tokens.viewer })).status, 200);
  assert.equal((await call('/ops/integrations/deliveries')).status, 401);
});

test('a manager asks for a send: it waits; a viewer cannot approve; rejecting sends nothing; approving tries to send and the failure is on record', async () => {
  const name = await integration({ url: 'https://hooks.example.invalid/v1' }); // cannot be reached, so we also see a real failure
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const start = async () => {
    const r = await call('/agent/runs', { method: 'POST', token: tokens.manager, body: { prompt: `Send the event order.escalated to ${name}` } });
    assert.equal(r.status, 202);
    const id = r.json.data.id;
    for (let i = 0; i < 60; i++) {
      const run = (await call(`/agent/runs/${id}`, { token: tokens.manager })).json.data;
      if (['awaiting_approval', 'completed', 'failed'].includes(run.status)) return { id, status: run.status };
      await sleep(250);
    }
    throw new Error('run did not stop');
  };
  const pendingFor = async (runId) => {
    const l = (await call(`/approvals?status=pending&runId=${runId}`, { token: tokens.admin })).json.data;
    return (l.approvals ?? l).filter((a) => a.actionType === 'send_to_system');
  };

  // 1. ask, wait
  const first = await start();
  assert.equal(first.status, 'awaiting_approval');
  const [a1] = await pendingFor(first.id);
  assert.ok(a1, 'a send request is waiting');
  assert.equal(a1.risk.level, 'medium');
  assert.equal(a1.preview.kind, 'webhook');
  assert.equal(a1.preview.event, 'order.escalated');
  assert.equal(a1.preview.system, name);
  assert.equal((await query('SELECT count(*)::int AS n FROM integration_deliveries WHERE integration = $1', [name])).rows[0].n, 0);
  // 2. a viewer cannot decide
  assert.equal((await call(`/approvals/${a1.id}/approve`, { method: 'POST', token: tokens.viewer, body: {} })).status, 403);
  // 3. reject: nothing is sent
  const rej = await call(`/approvals/${a1.id}/reject`, { method: 'POST', token: tokens.admin, body: { reason: 'Not needed' } });
  assert.equal(rej.status, 200);
  assert.equal((await query('SELECT count(*)::int AS n FROM integration_deliveries WHERE integration = $1', [name])).rows[0].n, 0);

  // 4. approve: the send is attempted (and fails, because that address does not exist); everything is recorded
  const second = await start();
  const [a2] = await pendingFor(second.id);
  const ok = await call(`/approvals/${a2.id}/approve`, { method: 'POST', token: tokens.admin, body: {} });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const d = (await query('SELECT status, attempts, error, approval_id, run_id FROM integration_deliveries WHERE integration = $1', [name])).rows;
  assert.equal(d.length, 1);
  assert.equal(d[0].status, 'failed');
  assert.equal(d[0].attempts, 3);
  assert.equal(d[0].approval_id, a2.id);
  assert.equal(d[0].run_id, second.id);
  const step = (await query(`SELECT status, error FROM agent_steps WHERE run_id = $1 AND tool_name = 'send_to_system' ORDER BY step_index DESC LIMIT 1`, [second.id])).rows[0];
  assert.ok(step.status === 'error' || step.status === 'success');
  assert.equal((await query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'ops.webhook_failed' AND details->>'approvalId' = $1`, [a2.id])).rows[0].n, 1);
});

test('a system that does not allow sending is refused before any approval is created', async () => {
  const name = await integration({ writable: false });
  const r = await call('/agent/runs', { method: 'POST', token: tokens.manager, body: { prompt: `Send the event order.escalated to ${name}` } });
  const id = r.json.data.id;
  for (let i = 0; i < 60; i++) {
    const run = (await call(`/agent/runs/${id}`, { token: tokens.manager })).json.data;
    if (['awaiting_approval', 'completed', 'failed'].includes(run.status)) { assert.notEqual(run.status, 'awaiting_approval'); break; }
    await new Promise((x) => setTimeout(x, 250));
  }
  assert.equal((await query('SELECT count(*)::int AS n FROM approvals WHERE run_id = $1', [id])).rows[0].n, 0);
  const step = (await query(`SELECT status, error FROM agent_steps WHERE run_id = $1 AND tool_name = 'send_to_system'`, [id])).rows[0];
  assert.equal(step.status, 'error');
  assert.match(step.error, /not allowed/);
});