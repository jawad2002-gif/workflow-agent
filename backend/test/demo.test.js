// Guest demo access: one click, read-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

test('guest demo signs in as a read-only viewer, and the token works', async () => {
  const demo = await call('/auth/demo', { method: 'POST', body: {} });
  assert.equal(demo.status, 200);
  assert.equal(demo.json.data.user.role, 'viewer');

  const me = await call('/auth/me', { token: demo.json.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.json.data.role, 'viewer');
});

test('a guest cannot start a run', async () => {
  const demo = await call('/auth/demo', { method: 'POST', body: {} });
  const run = await call('/agent/runs', {
    method: 'POST',
    token: demo.json.data.token,
    body: { prompt: 'Check orders delayed more than 24 hours' },
  });
  assert.equal(run.status, 403);
});
