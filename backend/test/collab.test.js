// Step 11: live updates, comments with @mentions, task assignees and per-event email choices.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { query, pool } from '../src/db/pool.js';
import { runTool } from '../src/tools/runner.js';
import { extractHandles, noteUuid } from '../src/services/mentions.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/api\/?$/, '') + '/api';
const tag = Date.now().toString(36);
async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (e, p) => (await call('/auth/login', { method: 'POST', body: { email: e, password: p } })).json.data.token;
const T = {};
const tokens = async () => {
  if (!T.admin) {
    [T.admin, T.manager, T.reviewer, T.operator, T.viewer] = await Promise.all([
      login('admin@example.com', 'Admin123!'), login('manager@example.com', 'Manager123!'), login('reviewer@example.com', 'Reviewer123!'),
      login('operator@example.com', 'Operator123!'), login('viewer@example.com', 'Viewer123!'),
    ]);
  }
  return T;
};
const taskIds = [];
const runIds = [];
const ids = {};
async function who() {
  if (!ids.manager) {
    const t = await tokens();
    const people = (await call('/collab/people', { token: t.operator })).json.data;
    for (const p of people) ids[p.email.split('@')[0]] = p.id;
  }
  return ids;
}
const waitFor = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) return v; await new Promise((x) => setTimeout(x, 100)); } };
const mailTo = (email, kind, entityId) => query("SELECT l.status FROM notification_log l JOIN users u ON u.id = l.user_id WHERE u.email = $1 AND l.kind = $2 AND l.entity_id = $3 AND l.status <> 'queued'", [email, kind, entityId]).then((r) => r.rows[0]);

after(async () => {
  await query("UPDATE users SET notify_email = true, notify_prefs = '{}' WHERE email IN ('manager@example.com','reviewer@example.com','operator@example.com')");
  if (taskIds.length) await query('DELETE FROM notification_log WHERE entity_id = ANY($1)', [taskIds]);
  await query("DELETE FROM notification_log WHERE kind = 'mention' AND subject LIKE '%mentioned you%' AND created_at > now() - interval '1 hour'");
  if (taskIds.length) { await query("DELETE FROM comments WHERE entity_type = 'task' AND entity_id = ANY($1)", [taskIds]); await query('DELETE FROM tasks WHERE id = ANY($1)', [taskIds]); }
  if (runIds.length) await query('DELETE FROM agent_runs WHERE id = ANY($1)', [runIds]);
  await query('DELETE FROM customers WHERE email LIKE $1', [`cb-${tag}-%`]);
  await pool.end();
});

async function newTask(token, extra = {}) {
  const r = await call('/ops/tasks', { method: 'POST', token, body: { title: `Collab task ${tag}`, ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  taskIds.push(r.json.data.id);
  return r.json.data;
}

// ---------- live updates ----------
test('Live updates: sign-in required, and a change elsewhere is announced at once', async () => {
  assert.equal((await fetch(`${BASE}/live`)).status, 401);
  const t = await tokens();
  const ctrl = new AbortController();
  const res = await fetch(`${BASE}/live`, { headers: { Authorization: `Bearer ${t.viewer}` }, signal: ctrl.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  const pump = (async () => { try { for (;;) { const { done, value } = await reader.read(); if (done) break; text += dec.decode(value); } } catch { /* aborted */ } })();
  await waitFor(() => text.includes('event: hello'));
  assert.match(text, /event: hello/);
  await newTask(t.operator); // somebody else does something
  await waitFor(() => text.includes('ops.task_created'));
  ctrl.abort();
  await pump;
  assert.match(text, /event: change\ndata: \{"type":"audit","action":"ops.task_created"/);
  assert.equal(text.includes('Collab task'), false, 'announcements carry ids only, never the content');
});

// ---------- comments ----------
test('Comments: runs and tasks, everyone reads, writers write, only the author or an admin deletes', async () => {
  const t = await tokens();
  const task = await newTask(t.operator);
  const base = { entityType: 'task', entityId: task.id };
  assert.equal((await call('/collab/comments', { method: 'POST', token: t.viewer, body: { ...base, body: 'hi' } })).status, 403);
  const c = await call('/collab/comments', { method: 'POST', token: t.operator, body: { ...base, body: 'Looks fine to me' } });
  assert.equal(c.status, 201);
  assert.equal(c.json.data.authorEmail, 'operator@example.com');
  const list = await call(`/collab/comments?entityType=task&entityId=${task.id}`, { token: t.viewer });
  assert.equal(list.json.data.length, 1);
  assert.equal((await call('/ops/tasks', { token: t.viewer })).json.data.find((x) => x.id === task.id).comments, 1);
  for (const bad of [{ ...base, body: '' }, { ...base, body: 'x'.repeat(1001) }, { entityType: 'user', entityId: task.id, body: 'x' }, { ...base, body: 'x', extra: 1 }]) {
    assert.equal((await call('/collab/comments', { method: 'POST', token: t.operator, body: bad })).status, 400);
  }
  assert.equal((await call('/collab/comments', { method: 'POST', token: t.operator, body: { entityType: 'task', entityId: '00000000-0000-4000-8000-000000000000', body: 'x' } })).status, 404);
  assert.equal((await call(`/collab/comments/${c.json.data.id}`, { method: 'DELETE', token: t.reviewer })).status, 403);
  assert.equal((await call(`/collab/comments/${c.json.data.id}`, { method: 'DELETE', token: t.admin })).status, 200);
  const audit = await call('/audit?limit=60', { token: t.admin });
  assert.ok(audit.json.data.some((a) => a.action === 'comment.added') && audit.json.data.some((a) => a.action === 'comment.deleted'));

  const { rows } = await query(`INSERT INTO agent_runs (prompt, messages, provider, phase, status) VALUES ('[test] comment run', '[]', 'mock', 'execution', 'completed') RETURNING id`);
  runIds.push(rows[0].id);
  const rc = await call('/collab/comments', { method: 'POST', token: t.manager, body: { entityType: 'run', entityId: rows[0].id, body: 'Good run' } });
  assert.equal(rc.status, 201);
});

// ---------- mentions ----------
test('Mentions: the handle is the part before the @ in an email, and addresses are not mentions', () => {
  assert.deepEqual(extractHandles('Hi @manager and @Reviewer. mail a@b.com or x@@y, @manager again, @_bad'), ['manager', 'reviewer']);
  assert.deepEqual(extractHandles('no mentions here'), []);
  assert.equal(extractHandles(Array.from({ length: 30 }, (_, i) => `@u${i}`).join(' ')).length, 10);
});

test('Mentions: the people named are emailed, you are not, and unknown names are ignored', async () => {
  const t = await tokens();
  const task = await newTask(t.operator);
  const c = await call('/collab/comments', { method: 'POST', token: t.operator, body: { entityType: 'task', entityId: task.id, body: '@manager please check, cc @operator and @nobodyhere' } });
  assert.deepEqual(c.json.data.mentions.map((m) => m.handle).sort(), ['manager', 'operator']);
  const sent = await waitFor(() => mailTo('manager@example.com', 'mention', c.json.data.id));
  assert.ok(sent && ['simulated', 'sent'].includes(sent.status));
  await new Promise((x) => setTimeout(x, 300));
  assert.equal(await mailTo('operator@example.com', 'mention', c.json.data.id), undefined, 'the author is not emailed about their own comment');
});

test('Mentions work in approval comments too', async () => {
  const t = await tokens();
  const { rows: run } = await query(`INSERT INTO agent_runs (prompt, messages, provider, phase, status) VALUES ('[test] mention approval', '[]', 'mock', 'execution', 'awaiting_approval') RETURNING id`);
  runIds.push(run[0].id);
  const { rows: c } = await query(`INSERT INTO customers (name, email, tier) VALUES ('Mention Test', $1, 'standard') RETURNING id, email`, [`cb-${tag}-a@example.com`]);
  const { rows: e } = await query(`INSERT INTO email_outbox (run_id, customer_id, to_email, subject, body) VALUES ($1, $2, $3, 'Payment reminder for your order', 'Please pay.') RETURNING id`, [run[0].id, c[0].id, c[0].email]);
  const r = await runTool(run[0].id, 'send_email', { emailId: e[0].id }, { agent: 'execution' });
  if (r.status !== 'pending_approval') return;
  const res = await call(`/approvals/${r.approvalId}/comments`, { method: 'POST', token: t.reviewer, body: { body: 'Can you look, @manager?' } });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const row = await waitFor(async () => (await query("SELECT l.status FROM notification_log l JOIN users u ON u.id = l.user_id WHERE u.email = 'manager@example.com' AND l.kind = 'mention' AND l.entity_id = $1 AND l.status <> 'queued'", [noteUuid(res.json.data.id)])).rows[0]);
  assert.ok(row);
});

// ---------- email choices ----------
test('Email choices: each kind can be switched off on its own, and the master switch stops everything', async () => {
  const t = await tokens();
  const m = t.manager;
  const put = (body) => call('/notifications/prefs', { method: 'PUT', token: m, body });
  assert.equal((await put({ events: { mention: false } })).json.data.events.mention, false);
  assert.equal((await call('/notifications/prefs', { token: m })).json.data.events.approval_pending, true);
  assert.equal((await put({ events: { nonsense: true } })).status, 400);
  assert.equal((await put({})).status, 400);
  const task = await newTask(t.operator);
  const c1 = await call('/collab/comments', { method: 'POST', token: t.operator, body: { entityType: 'task', entityId: task.id, body: 'hello @manager' } });
  await new Promise((x) => setTimeout(x, 600));
  assert.equal(await mailTo('manager@example.com', 'mention', c1.json.data.id), undefined, 'mention emails are off');
  // other kinds still arrive: assigning a task is a different kind
  await put({ events: { mention: true, task_assigned: true } });
  const t2 = await newTask(t.operator, { assigneeId: (await who()).manager });
  assert.ok(await waitFor(() => mailTo('manager@example.com', 'task.assigned', t2.id)));
  // master switch
  await put({ notifyEmail: false });
  const t3 = await newTask(t.operator, { assigneeId: (await who()).manager });
  await new Promise((x) => setTimeout(x, 600));
  assert.equal(await mailTo('manager@example.com', 'task.assigned', t3.id), undefined);
  await put({ notifyEmail: true });
});

// ---------- task assignees ----------
test('Tasks: assign, reassign, unassign, filter "mine", and only people with permission can', async () => {
  const t = await tokens();
  const p = await who();
  const task = await newTask(t.operator, { assigneeId: p.reviewer });
  assert.equal(task.assignee.email, 'reviewer@example.com');
  assert.ok(await waitFor(() => mailTo('reviewer@example.com', 'task.assigned', task.id)), 'the assignee is emailed');
  const mine = await call('/ops/tasks?assigned=me', { token: t.reviewer });
  assert.ok(mine.json.data.some((x) => x.id === task.id));
  assert.ok(!(await call('/ops/tasks?assigned=me', { token: t.manager })).json.data.some((x) => x.id === task.id));
  const re = await call(`/ops/tasks/${task.id}`, { method: 'PATCH', token: t.operator, body: { assigneeId: p.manager } });
  assert.equal(re.json.data.assignee.email, 'manager@example.com');
  const un = await call(`/ops/tasks/${task.id}`, { method: 'PATCH', token: t.operator, body: { assigneeId: null } });
  assert.equal(un.json.data.assignee, null);
  assert.equal((await call(`/ops/tasks/${task.id}`, { method: 'PATCH', token: t.viewer, body: { assigneeId: p.manager } })).status, 403);
  assert.equal((await call(`/ops/tasks/${task.id}`, { method: 'PATCH', token: t.operator, body: { assigneeId: '00000000-0000-4000-8000-000000000000' } })).status, 400);
  assert.equal((await call(`/ops/tasks/${task.id}`, { method: 'PATCH', token: t.operator, body: {} })).status, 400);
  // assigning to yourself sends no email
  const own = await newTask(t.operator, { assigneeId: p.operator });
  await new Promise((x) => setTimeout(x, 400));
  assert.equal(await mailTo('operator@example.com', 'task.assigned', own.id), undefined);
  // finishing still works and keeps the assignee
  const done = await call(`/ops/tasks/${task.id}`, { method: 'PATCH', token: t.operator, body: { status: 'done' } });
  assert.equal(done.json.data.status, 'done');
  const audit = await call('/audit?limit=80', { token: t.admin });
  assert.ok(audit.json.data.some((a) => a.action === 'ops.task_assigned'));
});

test('A turned-off person cannot be assigned or mentioned', async () => {
  const t = await tokens();
  const { rows } = await query("INSERT INTO users (email, name, role, password_hash, active) VALUES ($1, 'Gone Person', 'operator', 'x', false) RETURNING id", [`gone-${tag}@example.com`]);
  try {
    const r = await call('/ops/tasks', { method: 'POST', token: t.operator, body: { title: 'Should not work', assigneeId: rows[0].id } });
    assert.equal(r.status, 400);
    const task = await newTask(t.operator);
    const c = await call('/collab/comments', { method: 'POST', token: t.operator, body: { entityType: 'task', entityId: task.id, body: `hi @gone-${tag}` } });
    assert.deepEqual(c.json.data.mentions, []);
  } finally { await query('DELETE FROM users WHERE id = $1', [rows[0].id]); }
});