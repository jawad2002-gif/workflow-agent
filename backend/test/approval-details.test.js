// Step 2: approval details (confidence, reasoning, evidence), edit before approving,
// asking the agents, assigning to a person, and comments. Runs against the API with LLM_PROVIDER=mock.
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

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';

async function call(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (email, password) => (await call('/auth/login', { method: 'POST', body: { email, password } })).json.data;
const admin = () => login('admin@example.com', 'Admin123!');
const reviewer = () => login('reviewer@example.com', 'Reviewer123!');
const manager = () => login('manager@example.com', 'Manager123!');
const viewer = () => login('viewer@example.com', 'Viewer123!');

// Starts an apology run and returns its pending approvals.
async function pendingApprovals(token) {
  const start = await call('/agent/runs', {
    method: 'POST',
    token,
    body: { prompt: 'Find customers with delayed orders and send them an apology email' },
  });
  const runId = start.json.data.id;
  for (let i = 0; i < 60; i++) {
    const run = (await call(`/agent/runs/${runId}`, { token })).json.data;
    if (run.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const list = (await call(`/approvals?status=pending&runId=${runId}&limit=100`, { token })).json.data;
  return { runId, approvals: list };
}

let shared;
async function setup() {
  if (shared) return shared;
  const a = await admin();
  const { runId, approvals } = await pendingApprovals(a.token);
  assert.ok(approvals.length > 0, 'the run should create approvals');
  shared = { a, runId, approval: approvals[0] };
  return shared;
}

test('details show confidence with every point explained, reasoning and evidence', async () => {
  const { a, approval } = await setup();
  const r = await call(`/approvals/${approval.id}`, { token: a.token });
  assert.equal(r.status, 200);
  const { insight, notes } = r.json.data;
  assert.ok(Array.isArray(notes));
  const c = insight.confidence;
  assert.ok(c.score >= 0 && c.score <= 100);
  assert.ok(['low', 'medium', 'high'].includes(c.level));
  const sum = c.factors.reduce((s, f) => s + f.delta, 0);
  assert.equal(c.score, Math.max(0, Math.min(100, sum)), 'the score is exactly the sum of the listed points');
  assert.ok(insight.reasoning.length >= 2);
  const keys = insight.evidence.map((e) => e.key);
  for (const k of ['customer', 'order', 'payment', 'history']) assert.ok(keys.includes(k), k);
  assert.ok(insight.evidence.find((e) => e.key === 'order').steps.length > 0, 'evidence links to research steps');
});

test('editing an email changes the draft, keeps the original, re-scores risk and is audited', async () => {
  const { a, approval } = await setup();
  const before = (await call(`/approvals/${approval.id}`, { token: a.token })).json.data;
  const body = 'Hello, we are sorry your order is late. Here is 15% off your next order.';
  const r = await call(`/approvals/${approval.id}`, { method: 'PATCH', token: a.token, body: { body } });
  assert.equal(r.status, 200);
  const d = r.json.data;
  assert.equal(d.preview.body, body);
  assert.equal(d.original.body, before.preview.body);
  assert.ok(d.editedAt);
  assert.ok(d.risk.reasons.some((x) => x.key === 'mentions_discount'), 'risk sees the new text');
  assert.ok(d.notes.some((n) => n.kind === 'edit' && n.details.fields.includes('body')));

  const second = await call(`/approvals/${approval.id}`, { method: 'PATCH', token: a.token, body: { subject: 'Sorry about your order' } });
  assert.equal(second.json.data.original.body, before.preview.body, 'the first version is never overwritten');

  const audit = (await call('/audit', { token: a.token })).json.data;
  assert.ok(audit.some((x) => x.action === 'approval.edited' && x.entityId === approval.id));
});

test('bad edits are refused', async () => {
  const { a, approval } = await setup();
  const same = (await call(`/approvals/${approval.id}`, { token: a.token })).json.data.preview;
  assert.equal((await call(`/approvals/${approval.id}`, { method: 'PATCH', token: a.token, body: { subject: same.subject } })).status, 400);
  assert.equal((await call(`/approvals/${approval.id}`, { method: 'PATCH', token: a.token, body: { body: 'short' } })).status, 400);
  assert.equal((await call(`/approvals/${approval.id}`, { method: 'PATCH', token: a.token, body: { hack: 1 } })).status, 400);
  const v = await viewer();
  assert.equal((await call(`/approvals/${approval.id}`, { method: 'PATCH', token: v.token, body: { subject: 'Hello there' } })).status, 403);
});

test('asking the agents stores the question and an answer built from the records', async () => {
  const { a, approval } = await setup();
  const r = await call(`/approvals/${approval.id}/ask`, { method: 'POST', token: a.token, body: { question: 'Did the customer pay?' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.question.kind, 'question');
  assert.equal(r.json.data.answer.kind, 'answer');
  assert.match(r.json.data.answer.body, /paid|payment/i);
  const ar = await call(`/approvals/${approval.id}/ask`, { method: 'POST', token: a.token, body: { question: 'هل دفع العميل؟' } });
  assert.match(ar.json.data.answer.body, /[؀-ۿ]/, 'Arabic question, Arabic answer');
  assert.equal((await call(`/approvals/${approval.id}/ask`, { method: 'POST', token: a.token, body: { question: 'x' } })).status, 400);
});

test('assigning: only the assignee or an admin can decide, and "assigned to me" filters', async () => {
  const a = await admin();
  const rv = await reviewer();
  const { approvals } = await pendingApprovals(a.token);
  // Pick an approval a reviewer may decide (low or medium risk). High risk needs a manager.
  const target = [...approvals].reverse().find((x) => ['low', 'medium'].includes(x.risk?.level)) ?? approvals[approvals.length - 1];
  const people = (await call('/approvals/assignees', { token: a.token })).json.data;
  assert.ok(people.every((p) => ['admin', 'manager', 'reviewer'].includes(p.role)));

  // Assign to the admin: the reviewer can no longer decide it.
  const r = await call(`/approvals/${target.id}/assign`, { method: 'POST', token: a.token, body: { userId: a.user.id, note: 'mine' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.assignedTo.id, a.user.id);
  const blocked = await call(`/approvals/${target.id}/approve`, { method: 'POST', token: rv.token, body: {} });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, 'ASSIGNED_TO_OTHER');
  assert.equal((await call(`/approvals/${target.id}`, { method: 'PATCH', token: rv.token, body: { subject: 'Changed by reviewer' } })).status, 403);

  // Hand it to the manager (a manager may decide any risk level): now it is in their list and they can decide it.
  const mg = await manager();
  await call(`/approvals/${target.id}/assign`, { method: 'POST', token: a.token, body: { userId: mg.user.id } });
  const mine = (await call('/approvals?status=pending&assigned=me&limit=100', { token: mg.token })).json.data;
  assert.ok(mine.some((x) => x.id === target.id));
  const ok = await call(`/approvals/${target.id}/reject`, { method: 'POST', token: mg.token, body: { reason: 'test' } });
  assert.equal(ok.status, 200);

  // A viewer cannot be an assignee.
  const v = await viewer();
  const other = approvals.find((x) => x.id !== target.id);
  if (other) {
    const bad = await call(`/approvals/${other.id}/assign`, { method: 'POST', token: a.token, body: { userId: v.user.id } });
    assert.equal(bad.status, 400);
  }
});

test('comments are saved in the activity thread', async () => {
  const { a, approval } = await setup();
  const r = await call(`/approvals/${approval.id}/comments`, { method: 'POST', token: a.token, body: { body: 'Checked, looks right.' } });
  assert.equal(r.status, 201);
  const d = (await call(`/approvals/${approval.id}`, { token: a.token })).json.data;
  assert.ok(d.notes.some((n) => n.kind === 'comment' && n.body === 'Checked, looks right.'));
  const list = (await call(`/approvals?status=pending&limit=100`, { token: a.token })).json.data;
  assert.ok(list.find((x) => x.id === approval.id).noteCount >= 1);
});

test('after an edit, approving sends the edited email', async () => {
  const { a, approval, runId } = await setup();
  const r = await call(`/approvals/${approval.id}/approve`, { method: 'POST', token: a.token, body: {} });
  assert.equal(r.status, 200);
  const trace = (await call(`/agent/runs/${runId}/trace`, { token: a.token })).json.data;
  const step = trace.steps.find((s) => s.approvalId === approval.id);
  assert.equal(step.status, 'success');
  assert.equal(step.output.subject, 'Sorry about your order');
  // Clean up the rest of this run.
  const rest = (await call(`/approvals?status=pending&runId=${runId}&limit=100`, { token: a.token })).json.data;
  for (const x of rest) await call(`/approvals/${x.id}/reject`, { method: 'POST', token: a.token, body: { reason: 'cleanup' } });
});
