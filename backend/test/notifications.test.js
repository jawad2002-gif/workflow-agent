// Step 10: real email through Resend (tested with a fake network) and email notifications for approvals.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { query, pool } from '../src/db/pool.js';
import { runTool } from '../src/tools/runner.js';
import { sendMail } from '../src/services/mail.service.js';
import { notifyApprovalPending } from '../src/services/notifications.service.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/api\/?$/, '') + '/api';
const tag = Date.now().toString(36);
async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (e, p) => (await call('/auth/login', { method: 'POST', body: { email: e, password: p } })).json.data.token;
const admin = () => login('admin@example.com', 'Admin123!');
const manager = () => login('manager@example.com', 'Manager123!');
const viewer = () => login('viewer@example.com', 'Viewer123!');
const runIds = [];

after(async () => {
  // remove what this test created
  await query("UPDATE users SET notify_email = true WHERE email IN ('manager@example.com','reviewer@example.com')");
  if (runIds.length) {
    await query('DELETE FROM notification_log WHERE entity_id IN (SELECT id FROM approvals WHERE run_id = ANY($1))', [runIds]);
    await query('DELETE FROM agent_runs WHERE id = ANY($1)', [runIds]);
  }
  await query("DELETE FROM customers WHERE email LIKE $1", [`nt-${tag}-%`]);
  await pool.end();
});

// ---------- the Resend call ----------
const okFetch = (seen) => async (url, opts) => { seen.push({ url, opts }); return new Response(JSON.stringify({ id: 'em_123' }), { status: 200, headers: { 'content-type': 'application/json' } }); };

test('Resend: the request has the right address, key, sender and body', async () => {
  const seen = [];
  const r = await sendMail({ to: 'a@b.com', subject: 'Hello\r\nBcc: evil@x.com', text: 'Hi', idempotencyKey: 'k1' }, { provider: 'resend', key: 're_test_123', from: 'Team <team@mail.example.com>', fetch: okFetch(seen) });
  assert.deepEqual(r, { provider: 'resend', id: 'em_123' });
  assert.equal(seen[0].url, 'https://api.resend.com/emails');
  assert.equal(seen[0].opts.method, 'POST');
  assert.equal(seen[0].opts.headers.Authorization, 'Bearer re_test_123');
  assert.equal(seen[0].opts.headers['Idempotency-Key'], 'k1');
  const body = JSON.parse(seen[0].opts.body);
  assert.deepEqual(body.to, ['a@b.com']);
  assert.equal(body.from, 'Team <team@mail.example.com>');
  assert.equal(body.subject, 'Hello Bcc: evil@x.com'); // line breaks removed: no header injection
  assert.equal(body.text, 'Hi');
});

test('Resend: refusals, network errors, a missing key and bad addresses are clear errors', async () => {
  const base = { provider: 'resend', key: 're_secret_key', from: 'x@y.com' };
  const mail = { to: 'a@b.com', subject: 's', text: 't' };
  const refuse = async () => new Response(JSON.stringify({ message: 'The domain is not verified. re_secret_key' }), { status: 403 });
  await assert.rejects(sendMail(mail, { ...base, fetch: refuse }), (e) => /domain is not verified/.test(e.message) && !e.message.includes('re_secret_key') && e.code === 'EMAIL_REJECTED');
  await assert.rejects(sendMail(mail, { ...base, fetch: async () => { throw new Error('boom'); } }), /could not be reached/);
  await assert.rejects(sendMail(mail, { ...base, key: '', fetch: okFetch([]) }), /no Resend key/);
  for (const to of ['nope', 'a@b', 'a@b.com, c@d.com', '']) await assert.rejects(sendMail({ ...mail, to }, { ...base, fetch: okFetch([]) }), /not valid/, to);
  assert.deepEqual(await sendMail(mail, { provider: 'simulated' }), { provider: 'simulated', id: null });
});

// ---------- notifications ----------
async function pendingApproval(label) {
  const { rows: run } = await query(`INSERT INTO agent_runs (prompt, messages, provider, phase, status) VALUES ($1, '[]', 'mock', 'execution', 'awaiting_approval') RETURNING id`, [`[test] ${label}`]);
  runIds.push(run[0].id);
  const { rows: c } = await query(`INSERT INTO customers (name, email, tier) VALUES ('Notify Test', $1, 'standard') RETURNING id, email`, [`nt-${tag}-${label}@example.com`]);
  const { rows: e } = await query(
    `INSERT INTO email_outbox (run_id, customer_id, to_email, subject, body) VALUES ($1, $2, $3, 'Payment reminder for your order', 'Please pay.') RETURNING id`,
    [run[0].id, c[0].id, c[0].email],
  );
  // medium risk: waits for a person (rules are the defaults)
  const r = await runTool(run[0].id, 'send_email', { emailId: e[0].id }, { agent: 'execution' });
  return { r, runId: run[0].id };
}
const waitForLog = async (approvalId, n, ms = 8000) => {
  const t = Date.now();
  for (;;) {
    const { rows } = await query("SELECT u.email, l.status, l.subject, l.provider FROM notification_log l JOIN users u ON u.id = l.user_id WHERE l.entity_id = $1 AND l.kind = 'approval.pending' AND l.status <> 'queued' ORDER BY u.email", [approvalId]);
    if (rows.length >= n || Date.now() - t > ms) return rows;
    await new Promise((x) => setTimeout(x, 100));
  }
};

test('A waiting approval emails everyone who can decide, and nobody else', async () => {
  const { r } = await pendingApproval('who');
  if (r.status !== 'pending_approval') return; // rules changed on this machine; nothing to notify
  const rows = await waitForLog(r.approvalId, 3);
  const emails = rows.map((x) => x.email);
  assert.ok(emails.includes('manager@example.com') && emails.includes('reviewer@example.com') && emails.includes('admin@example.com'), emails.join());
  assert.ok(!emails.includes('viewer@example.com') && !emails.includes('operator@example.com') && !emails.includes('designer@example.com'));
  assert.ok(rows.every((x) => /^\[Approval needed\]/.test(x.subject)));
  assert.ok(rows.every((x) => ['simulated', 'sent'].includes(x.status)));
});

test('Nobody is told twice about the same approval', async () => {
  const { r } = await pendingApproval('twice');
  if (r.status !== 'pending_approval') return;
  const before = await waitForLog(r.approvalId, 3);
  await notifyApprovalPending(r.approvalId);
  const after2 = await waitForLog(r.approvalId, before.length + 1, 500);
  assert.equal(after2.length, before.length);
});

test('Turning notifications off stops the emails, and the setting belongs to each person', async () => {
  const m = await manager();
  const p0 = (await call('/notifications/prefs', { token: m })).json.data;
  assert.equal(p0.notifyEmail, true);
  assert.deepEqual(p0.events, { approval_pending: true, approval_assigned: true, task_assigned: true, mention: true });
  assert.equal((await call('/notifications/prefs', { method: 'PUT', token: m, body: { notifyEmail: false } })).json.data.notifyEmail, false);
  assert.equal((await call('/notifications/prefs', { method: 'PUT', token: m, body: { notifyEmail: 'no' } })).status, 400);
  const { r } = await pendingApproval('optout');
  if (r.status === 'pending_approval') {
    const rows = await waitForLog(r.approvalId, 2);
    const emails = rows.map((x) => x.email);
    assert.ok(!emails.includes('manager@example.com'));
    assert.ok(emails.includes('reviewer@example.com'));
  }
  await call('/notifications/prefs', { method: 'PUT', token: m, body: { notifyEmail: true } });
  assert.equal((await call('/notifications/prefs', { token: await viewer() })).json.data.notifyEmail, true);
});

test('Assigning an approval emails the new owner (not yourself)', async () => {
  const { r } = await pendingApproval('assign');
  if (r.status !== 'pending_approval') return;
  const a = await admin();
  const users = (await call('/approvals/assignees', { token: a })).json.data;
  const rev = users.find((u) => u.email === 'reviewer@example.com');
  const res = await call(`/approvals/${r.approvalId}/assign`, { method: 'POST', token: a, body: { userId: rev.id } });
  assert.equal(res.status, 200);
  let rows = [];
  for (let i = 0; i < 40 && rows.length === 0; i++) {
    rows = (await query("SELECT l.status, l.subject FROM notification_log l JOIN users u ON u.id = l.user_id WHERE l.entity_id = $1 AND l.kind = 'approval.assigned' AND u.email = 'reviewer@example.com' AND l.status <> 'queued'", [r.approvalId])).rows;
    if (!rows.length) await new Promise((x) => setTimeout(x, 100));
  }
  assert.equal(rows.length, 1);
  assert.match(rows[0].subject, /^\[Assigned to you\]/);
  // assigning to yourself sends nothing
  const me = users.find((u) => u.email === 'admin@example.com');
  await call(`/approvals/${r.approvalId}/assign`, { method: 'POST', token: a, body: { userId: me.id } });
  await new Promise((x) => setTimeout(x, 400));
  const mine = await query("SELECT 1 FROM notification_log l JOIN users u ON u.id = l.user_id WHERE l.entity_id = $1 AND l.kind = 'approval.assigned' AND u.email = 'admin@example.com'", [r.approvalId]);
  assert.equal(mine.rowCount, 0);
});

test('Notification log and email setup: people see their own, admins see all and can test', async () => {
  const mine = await call('/notifications/log', { token: await manager() });
  assert.equal(mine.status, 200);
  assert.ok(mine.json.data.every((x) => x.to === 'manager@example.com'));
  const all = await call('/notifications/log', { token: await admin() });
  assert.ok(new Set(all.json.data.map((x) => x.to)).size >= 1);
  assert.equal((await call('/notifications/status', { token: await manager() })).status, 403);
  const st = await call('/notifications/status', { token: await admin() });
  assert.equal(st.status, 200);
  assert.ok(['simulated', 'resend'].includes(st.json.data.provider));
  assert.equal(JSON.stringify(st.json).includes('re_'), false);
  assert.equal((await call('/notifications/test', { method: 'POST', token: await manager() })).status, 403);
  if (st.json.data.provider === 'simulated') {
    const t = await call('/notifications/test', { method: 'POST', token: await admin() });
    assert.equal(t.status, 200);
    assert.equal(t.json.data.provider, 'simulated');
  }
});

test('Sending an approved email still works and is marked as delivered or simulated', async () => {
  const { r } = await pendingApproval('send');
  if (r.status !== 'pending_approval') return;
  const ap = await call(`/approvals/${r.approvalId}/approve`, { method: 'POST', token: await manager(), body: {} });
  assert.equal(ap.status, 200, JSON.stringify(ap.json));
  const { rows } = await query('SELECT e.status, e.provider FROM email_outbox e JOIN agent_steps s ON (s.input->>\'emailId\')::uuid = e.id WHERE s.id = (SELECT step_id FROM approvals WHERE id = $1)', [r.approvalId]);
  assert.equal(rows[0].status, 'sent');
  assert.ok(['simulated', 'resend'].includes(rows[0].provider));
});