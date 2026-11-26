// Customer card endpoint and the "who has not paid?" question.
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
const adminToken = async () =>
  (await call('/auth/login', { method: 'POST', body: { email: 'admin@example.com', password: 'Admin123!' } })).json.data.token;

test('customer overview returns orders, emails, tickets and a summary', async () => {
  const token = await adminToken();
  const list = await call('/customers?limit=1', { token });
  const id = list.json.data[0].id;

  const res = await call(`/customers/${id}/overview`, { token });
  assert.equal(res.status, 200);
  const d = res.json.data;
  assert.equal(d.customer.id, id);
  assert.ok(Array.isArray(d.orders) && Array.isArray(d.emails) && Array.isArray(d.tickets));
  assert.equal(d.summary.orders, d.orders.length);
  assert.equal(d.summary.unpaid, d.orders.filter((o) => o.unpaid).length);
});

test('customer overview: unknown id is 404, bad id is a validation error', async () => {
  const token = await adminToken();
  const missing = await call('/customers/00000000-0000-4000-8000-000000000000/overview', { token });
  assert.equal(missing.status, 404);
  const bad = await call('/customers/not-a-uuid/overview', { token });
  assert.equal(bad.status, 400);
});

test('"Who hasn\'t paid?" uses get_unpaid_orders and finishes without approval', async () => {
  const token = await adminToken();
  const start = await call('/agent/runs', { method: 'POST', token, body: { prompt: "Who hasn't paid?" } });
  assert.equal(start.status, 202);
  const runId = start.json.data.id;

  let status;
  for (let i = 0; i < 40; i++) {
    status = (await call(`/agent/runs/${runId}`, { token })).json.data.status;
    if (status === 'completed' || status === 'failed') break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(status, 'completed');

  const trace = await call(`/agent/runs/${runId}/trace`, { token });
  assert.match(JSON.stringify(trace.json), /get_unpaid_orders/);
});
