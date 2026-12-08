// Multi-agent pipeline: plan, research, analysis, execution, risk scoring and review.
// Runs against the API with LLM_PROVIDER=mock.
import { test, before, after } from 'node:test';
import { holdLowRisk } from './gate.helper.js';
import assert from 'node:assert/strict';
import { levelFor } from '../src/agent/risk.js';
import { agentForTool } from '../src/agent/agents.js';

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
const adminToken = async () =>
  (await call('/auth/login', { method: 'POST', body: { email: 'admin@example.com', password: 'Admin123!' } })).json.data.token;

async function waitFor(token, runId, done) {
  let run;
  for (let i = 0; i < 60; i++) {
    run = (await call(`/agent/runs/${runId}`, { token })).json.data;
    if (done.includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 250));
  }
  return run;
}

test('risk levels follow the fixed score bands', () => {
  assert.equal(levelFor(0), 'low');
  assert.equal(levelFor(29), 'low');
  assert.equal(levelFor(30), 'medium');
  assert.equal(levelFor(60), 'high');
  assert.equal(levelFor(85), 'critical');
});

test('every tool belongs to exactly one agent', () => {
  assert.equal(agentForTool('get_delayed_orders'), 'research');
  assert.equal(agentForTool('send_email'), 'execution');
  assert.equal(agentForTool('issue_discount'), 'execution');
  assert.equal(agentForTool('no_such_tool'), null);
});

test('a question runs planner, research and reviewer, and skips execution', async () => {
  const token = await adminToken();
  const start = await call('/agent/runs', { method: 'POST', token, body: { prompt: "Who hasn't paid?" } });
  const run = await waitFor(token, start.json.data.id, ['completed', 'failed']);
  assert.equal(run.status, 'completed');

  const { run: r, steps, events } = (await call(`/agent/runs/${run.id}/trace`, { token })).json.data;
  assert.equal(r.phase, 'done');
  assert.ok(r.plan.steps.length > 0);
  assert.ok(r.review.verdict);
  assert.ok(steps.every((s) => s.agent === 'research'), 'a question only uses research tools');
  const names = events.map((e) => e.event);
  for (const e of ['plan.created', 'research.done', 'execution.skipped', 'review.done']) assert.ok(names.includes(e), e);
});

test('an action request is scored by the Risk Agent, pauses, then resumes and is reviewed', async () => {
  const token = await adminToken();
  const start = await call('/agent/runs', {
    method: 'POST',
    token,
    body: { prompt: 'Find customers with delayed orders and send them an apology email' },
  });
  const runId = start.json.data.id;
  const paused = await waitFor(token, runId, ['awaiting_approval', 'completed', 'failed']);
  assert.equal(paused.status, 'awaiting_approval');

  const trace = (await call(`/agent/runs/${runId}/trace`, { token })).json.data;
  assert.ok(trace.run.analysis, 'analysis findings are saved');
  const pending = trace.steps.filter((s) => s.status === 'pending_approval');
  assert.ok(pending.length > 0);
  for (const s of pending) {
    assert.equal(s.agent, 'execution');
    assert.ok(['low', 'medium', 'high', 'critical'].includes(s.risk.level));
    assert.ok(s.risk.reasons.length > 0);
  }
  assert.ok(trace.events.some((e) => e.event === 'risk.assessed'));

  const list = (await call('/approvals?status=pending&limit=100', { token })).json.data;
  const mine = (Array.isArray(list) ? list : list.items).filter((a) => a.runId === runId);
  assert.ok(mine.length > 0 && mine.every((a) => a.risk?.score >= 0));
  for (const a of mine) await call(`/approvals/${a.id}/reject`, { method: 'POST', token, body: { reason: 'test' } });

  const done = await waitFor(token, runId, ['completed', 'failed']);
  assert.equal(done.status, 'completed');
  const after = (await call(`/agent/runs/${runId}/trace`, { token })).json.data;
  assert.equal(after.run.phase, 'done');
  assert.ok(after.run.review.facts.actionsRejected >= mine.length);
  assert.equal(after.run.review.facts.emailsSent, 0, 'nothing is sent after a rejection');
  assert.ok(after.events.some((e) => e.event === 'execution.resumed'));
});
