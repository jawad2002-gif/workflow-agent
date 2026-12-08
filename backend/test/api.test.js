import { test, before, after } from 'node:test';
import { holdLowRisk } from './gate.helper.js';
import assert from 'node:assert/strict';

// These tests check the human approval gate, so low-risk actions must not be approved automatically.
let restoreGate;
before(async () => {
  restoreGate = await holdLowRisk();
});
after(async () => {
  await restoreGate?.();
});

const BASE = process.env.API_URL || 'http://localhost:4000/api';
let adminToken;
let viewerToken;

// token: undefined = use admin token, null = send no token
async function call(method, path, body, token) {
  const t = token === undefined ? adminToken : token;
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForRun(id, wanted, tries = 40) {
  for (let i = 0; i < tries; i++) {
    const { json } = await call('GET', `/agent/runs/${id}`);
    const run = json?.data?.run ?? json?.data ?? json;
    if (wanted.includes(run?.status)) return run;
    await sleep(250);
  }
  throw new Error(`Run ${id} never reached ${wanted.join('/')}`);
}

async function loginAs(email, password) {
  const { status, json } = await call('POST', '/auth/login', { email, password }, null);
  assert.equal(status, 200, `login failed for ${email}`);
  return json.data.token;
}

before(async () => {
  adminToken = await loginAs('admin@example.com', 'Admin123!');
  viewerToken = await loginAs('viewer@example.com', 'Viewer123!');
});

test('health endpoint responds without login', async () => {
  const { status } = await call('GET', '/health', null, null);
  assert.equal(status, 200);
});

test('login rejects a wrong password', async () => {
  const { status, json } = await call(
    'POST', '/auth/login', { email: 'admin@example.com', password: 'nope' }, null,
  );
  assert.equal(status, 401);
  assert.equal(json.error.code, 'INVALID_CREDENTIALS');
});

test('protected routes require a token', async () => {
  const { status, json } = await call('GET', '/orders', null, null);
  assert.equal(status, 401);
  assert.equal(json.error.code, 'UNAUTHENTICATED');
});

test('unknown route returns a structured 404 when logged in', async () => {
  const { status, json } = await call('GET', '/xyz');
  assert.equal(status, 404);
  assert.equal(json.error.code, 'NOT_FOUND');
});

test('invalid query is rejected with VALIDATION_ERROR', async () => {
  const { status, json } = await call('GET', '/orders?limit=500');
  assert.equal(status, 400);
  assert.equal(json.error.code, 'VALIDATION_ERROR');
});

test('viewer can read but cannot start runs or decide approvals', async () => {
  const read = await call('GET', '/orders?limit=3', null, viewerToken);
  assert.equal(read.status, 200);

  const run = await call('POST', '/agent/runs', { prompt: 'Check delayed orders' }, viewerToken);
  assert.equal(run.status, 403);
  assert.equal(run.json.error.code, 'FORBIDDEN');

  const fakeId = '00000000-0000-4000-8000-000000000000';
  const decide = await call('POST', `/approvals/${fakeId}/approve`, {}, viewerToken);
  assert.equal(decide.status, 403);
});

test('audit log is admin only', async () => {
  const denied = await call('GET', '/audit', null, viewerToken);
  assert.equal(denied.status, 403);
  const ok = await call('GET', '/audit');
  assert.equal(ok.status, 200);
});

test('sensitive actions pause for approval, are audited, and cannot be decided twice', async () => {
  const start = await call('POST', '/agent/runs', {
    prompt:
      'Check orders delayed more than 48 hours, verify payment status, and draft apologies with a 10% discount for VIP customers only.',
  });
  assert.equal(start.status, 202);
  const runId = start.json.data.id;

  const run = await waitForRun(runId, ['awaiting_approval', 'completed']);
  assert.equal(run.status, 'awaiting_approval', 'agent must stop at the approval gate');

  // Approvals from one turn are created one after another, so more can appear after
  // the run first shows awaiting_approval. Keep rejecting until the run completes.
  const rejectedIds = [];
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const pending = await call('GET', '/approvals?status=pending');
    const list = pending.json.data?.approvals ?? pending.json.data ?? [];
    const mine = list.filter((a) => (a.runId ?? a.run_id) === runId);
    for (const a of mine) {
      const r = await call('POST', `/approvals/${a.id}/reject`, { reason: 'Test rejection' });
      assert.equal(r.status, 200);
      rejectedIds.push(a.id);
    }
    const current = await call('GET', `/agent/runs/${runId}`);
    const status = (current.json?.data?.run ?? current.json?.data ?? current.json)?.status;
    if (status === 'completed') break;
    await sleep(250);
  }
  assert.ok(rejectedIds.length > 0, 'run must have pending approvals');
  await waitForRun(runId, ['completed']);

  const again = await call('POST', `/approvals/${rejectedIds[0]}/approve`, {});
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'ALREADY_DECIDED');

  // The decision must be recorded in the audit log with who did it.
  const audit = await call('GET', '/audit?limit=200');
  const entry = audit.json.data.find(
    (e) => e.action === 'approval.rejected' && e.entityId === rejectedIds[0],
  );
  assert.ok(entry, 'rejection must appear in the audit log');
  assert.equal(entry.userEmail, 'admin@example.com');

  // The reason must be stored with the rejected approval.
  const rejected = await call('GET', `/approvals?status=rejected&runId=${runId}`);
  const rlist = rejected.json.data?.approvals ?? rejected.json.data ?? [];
  assert.ok(rlist.some((a) => a.reason === 'Test rejection'), 'rejection reason must be saved');
});

test('trace exposes per-step timing', async () => {
  const runs = await call('GET', '/agent/runs');
  const list = runs.json.data?.runs ?? runs.json.data ?? [];
  assert.ok(list.length > 0);
  const trace = await call('GET', `/agent/runs/${list[0].id}/trace`);
  assert.equal(trace.status, 200);
  const steps = trace.json.data?.steps ?? trace.json.steps ?? [];
  assert.ok(steps.length > 0);
  assert.ok('durationMs' in steps[0] && 'offsetMs' in steps[0]);
});