// Step 6: roles, permissions, user management and API keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';
async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (e, p) => (await call('/auth/login', { method: 'POST', body: { email: e, password: p } })).json.data.token;
const admin = () => login('admin@example.com', 'Admin123!');
const stamp = Date.now();

test('login returns the permission list for the role', async () => {
  const r = await call('/auth/login', { method: 'POST', body: { email: 'designer@example.com', password: 'Designer123!' } });
  const p = r.json.data.user.permissions;
  assert.ok(p.includes('workflow.design'));
  assert.ok(!p.includes('approval.decide'));
});

test('designer can design workflows but cannot decide approvals; operator can run but not design', async () => {
  const d = await login('designer@example.com', 'Designer123!');
  const o = await login('operator@example.com', 'Operator123!');
  const g = { nodes: [], edges: [] };
  assert.equal((await call('/workflows', { method: 'POST', token: o, body: { name: 'x', graph: g } })).status, 403);
  assert.notEqual((await call('/workflows', { method: 'POST', token: d, body: { name: 'x', graph: g } })).status, 403);
  assert.equal((await call('/approvals/assignees', { token: d })).status, 403);
  assert.equal((await call('/agent/runs', { method: 'POST', token: await login('viewer@example.com', 'Viewer123!'), body: { prompt: 'hello there' } })).status, 403);
});

test('only an admin can see users, keys and the audit log', async () => {
  for (const [e, p] of [['manager@example.com', 'Manager123!'], ['reviewer@example.com', 'Reviewer123!'], ['viewer@example.com', 'Viewer123!']]) {
    const t = await login(e, p);
    assert.equal((await call('/access/users', { token: t })).status, 403);
    assert.equal((await call('/access/api-keys', { token: t })).status, 403);
  }
  assert.equal((await call('/access/users', { token: await admin() })).status, 200);
});

test('role matrix is readable by any signed-in user', async () => {
  const r = await call('/access/roles', { token: await login('viewer@example.com', 'Viewer123!') });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data.matrix.viewer, ['view']);
});

test('a role change takes effect immediately and is audited', async () => {
  const a = await admin();
  const email = `tmp${stamp}@example.com`;
  const made = await call('/access/users', { method: 'POST', token: a, body: { email, name: 'Temp User', role: 'reviewer', password: 'Passw0rd!!' } });
  assert.equal(made.status, 201);
  const t = await login(email, 'Passw0rd!!');
  assert.equal((await call('/approvals/assignees', { token: t })).status, 200);
  const ch = await call(`/access/users/${made.json.data.id}`, { method: 'PATCH', token: a, body: { role: 'viewer' } });
  assert.equal(ch.status, 200);
  // same token, new role
  assert.equal((await call('/approvals/assignees', { token: t })).status, 403);
  const audit = await call(`/audit?action=user.role_changed&q=${encodeURIComponent(email)}`, { token: a });
  assert.ok(audit.json.data.length >= 1);
  // switching the account off blocks the old token and new logins
  await call(`/access/users/${made.json.data.id}`, { method: 'PATCH', token: a, body: { active: false } });
  assert.equal((await call('/auth/me', { token: t })).status, 401);
  assert.equal((await call('/auth/login', { method: 'POST', body: { email, password: 'Passw0rd!!' } })).status, 401);
});

test('safety rules: no self change, always one admin, no duplicate email', async () => {
  const a = await admin();
  const users = (await call('/access/users', { token: a })).json.data;
  const me = users.find((u) => u.email === 'admin@example.com');
  assert.equal((await call(`/access/users/${me.id}`, { method: 'PATCH', token: a, body: { role: 'viewer' } })).status, 400);
  assert.equal((await call(`/access/users/${me.id}`, { method: 'PATCH', token: a, body: { active: false } })).status, 400);
  const dup = await call('/access/users', { method: 'POST', token: a, body: { email: 'ADMIN@example.com', name: 'x', role: 'viewer', password: 'Passw0rd!!' } });
  assert.equal(dup.status, 409);
});

test('API keys are stored encrypted, shown masked, and revocation is audited', async () => {
  const a = await admin();
  const svc = `test-${stamp}`;
  const secret = `sk-test-${stamp}-ABCD1234`;
  const made = await call('/access/api-keys', { method: 'POST', token: a, body: { name: 'Test key', service: svc, secret } });
  assert.equal(made.status, 201);
  assert.equal(made.json.data.last4, '1234');
  const list = await call('/access/api-keys', { token: a });
  assert.ok(!JSON.stringify(list.json).includes(secret), 'the secret must never come back');
  const { pool } = await import('../src/db/pool.js');
  const raw = await pool.query('SELECT key_enc FROM api_keys WHERE id = $1', [made.json.data.id]);
  assert.ok(!raw.rows[0].key_enc.includes('ABCD'), 'stored value is encrypted');
  const { getServiceKey } = await import('../src/services/access.service.js');
  assert.equal(await getServiceKey(svc), secret);
  assert.equal((await call(`/access/api-keys/${made.json.data.id}`, { method: 'DELETE', token: a })).status, 200);
  assert.equal(await getServiceKey(svc), null);
  const audit = await call('/audit?action=apikey.revoked', { token: a });
  assert.ok(audit.json.data.length >= 1);
  await pool.end();
});