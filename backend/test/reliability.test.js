// Step 13: what happens when things go wrong. Provider down, timeouts, bad replies, a crash,
// a repeated tool call, and two people pressing Approve at the same moment.
// The AI-provider tests run in this process with fake providers; the approval test uses the API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { withResilience, isTemporary, checkReply } from '../src/llm/resilient.js';
import { setLLM } from '../src/llm/index.js';
import { mockProvider } from '../src/llm/mock.js';
import { runPlanner } from '../src/agent/thinkers.js';
import { createRun, continueRun } from '../src/agent/agent.js';
import { runTool } from '../src/tools/runner.js';
import { recoverStuckRuns } from '../src/services/watchdog.service.js';
import { pool, query } from '../src/db/pool.js';
import { holdLowRisk } from './gate.helper.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';
const stamp = Date.now();
const fast = { baseDelayMs: 0, sleep: async () => {} };
const err = (status, message = 'boom') => Object.assign(new Error(message), { status });
const ok = (t = 'Fine.') => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
const runIds = [];
let restoreGate;

before(async () => { restoreGate = await holdLowRisk(); });
after(async () => {
  setLLM(null);
  await restoreGate?.();
  if (runIds.length) await query('DELETE FROM agent_runs WHERE id = ANY($1)', [runIds]);
  await pool.end();
});

async function login(email, password) {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return (await r.json()).data.token;
}
const newRun = async (prompt) => { const r = await createRun(prompt); runIds.push(r.id); return r; };

// ---------- 1. The AI provider is unavailable ----------
test('provider down: tries again, then says clearly that the provider is unavailable', async () => {
  let calls = 0;
  const llm = withResilience({ name: 'x', createMessage: async () => { calls++; throw err(503, 'overloaded'); } }, { ...fast, retries: 2 });
  await assert.rejects(llm.createMessage({}), (e) => e.code === "LLM_UNAVAILABLE" && e.statusCode === 503 && /unavailable/i.test(e.message));
  assert.equal(calls, 3);
});

test('a temporary failure that clears up is invisible to the run, and the waits grow', async () => {
  let calls = 0;
  const waits = [];
  const llm = withResilience(
    { name: 'x', createMessage: async () => { if (++calls < 3) throw err(429, 'rate limited'); return ok(); } },
    { retries: 3, baseDelayMs: 100, random: () => 0.5, sleep: async (ms) => waits.push(ms) },
  );
  const res = await llm.createMessage({});
  assert.equal(res.content[0].text, 'Fine.');
  assert.equal(calls, 3);
  assert.deepEqual(waits, [100, 200]); // doubles each time
});

test('a permanent problem (bad key, bad request) is not retried', async () => {
  let calls = 0;
  const llm = withResilience({ name: 'x', createMessage: async () => { calls++; throw err(401, 'invalid x-api-key'); } }, { ...fast, retries: 3 });
  await assert.rejects(llm.createMessage({}), (e) => e.code === 'LLM_REJECTED');
  assert.equal(calls, 1);
  assert.equal(isTemporary(err(400)), false);
  assert.equal(isTemporary(err(500)), true);
  assert.equal(isTemporary(Object.assign(new Error('x'), { code: 'ECONNRESET' })), true);
});

// ---------- 2. An API times out ----------
test('a provider that never answers is cut off after the time limit, and the call is aborted', async () => {
  let aborted = false;
  const hang = { name: 'x', createMessage: ({ signal }) => new Promise(() => signal.addEventListener('abort', () => { aborted = true; })) };
  const llm = withResilience(hang, { ...fast, timeoutMs: 40, retries: 1 });
  const t0 = Date.now();
  await assert.rejects(llm.createMessage({}), (e) => e.code === 'LLM_UNAVAILABLE' && /did not answer/.test(e.message));
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(aborted, true);
});

// ---------- 3. The AI returns something broken ----------
test('a broken reply is retried; a tool call with non-object input is made safe', async () => {
  let calls = 0;
  const llm = withResilience(
    { name: 'x', createMessage: async () => (++calls === 1 ? { stop_reason: 'end_turn' } : { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_customers', input: 'not an object' }] }) },
    { ...fast, retries: 2 },
  );
  const res = await llm.createMessage({});
  assert.equal(calls, 2);
  assert.deepEqual(res.content[0].input, {});
  assert.throws(() => checkReply({ content: [{ type: 'tool_use', id: 'a' }] }), /without a name/);
  assert.throws(() => checkReply(null), /empty/);
});

test('the planner survives invalid JSON, wrong shapes and empty plans', async () => {
  for (const raw of ['sorry, I cannot plan', '{"steps": [ {"agent": ', '{"goal":"x","steps":"nope"}', '{"steps":[{"agent":"hacker","task":"rm -rf"}]}', '']) {
    const plan = await runPlanner({ createMessage: async () => ok(raw) }, 'Do the thing');
    assert.equal(plan.fallback, true, raw);
    assert.ok(plan.steps.length >= 3);
  }
  const good = await runPlanner({ createMessage: async () => ok('{"goal":"g","requiresExecution":false,"steps":[{"agent":"research","task":"look"}]}') }, 'p');
  assert.equal(good.fallback, undefined);
  assert.equal(good.steps.length, 1);
});

test('a tool call with garbage input or an unknown tool is refused with a message the agent can read', async () => {
  const run = await newRun(`garbage ${stamp}`);
  const a = await runTool(run.id, 'find_customers', 'not an object');
  assert.equal(a.ok, false);
  assert.match(a.error, /Invalid input/);
  const b = await runTool(run.id, 'find_customers', { search: 'x', evil: true });
  assert.equal(b.ok, false);
  const c = await runTool(run.id, 'delete_everything', {});
  assert.equal(c.ok, false);
  assert.match(c.error, /Unknown tool/);
});

// ---------- 4. A whole run when the provider fails ----------
test('run: provider down the whole time ends as failed with a clear reason, nothing half-done', async () => {
  setLLM(withResilience({ name: 'down', createMessage: async () => { throw err(503, 'overloaded'); } }, { ...fast, retries: 1 }));
  const run = await newRun(`Who hasn't paid? ${stamp}`);
  const r = await continueRun(run.id);
  assert.equal(r.status, 'failed');
  const { rows } = await query('SELECT status, summary, finished_at FROM agent_runs WHERE id = $1', [run.id]);
  assert.equal(rows[0].status, 'failed');
  assert.match(rows[0].summary, /unavailable/i);
  assert.ok(rows[0].finished_at);
  const ev = await query(`SELECT event FROM agent_events WHERE run_id = $1 AND event = 'agent.failed'`, [run.id]);
  assert.equal(ev.rows.length, 1);
  setLLM(null);
});

test('run: a provider that fails once and then recovers still completes the run', async () => {
  let failed = 0;
  setLLM(withResilience({ name: 'flaky', createMessage: async (a) => { if (failed++ === 0) throw err(529, 'overloaded'); return mockProvider.createMessage(a); } }, { ...fast, retries: 2 }));
  const run = await newRun(`Who hasn't paid? list all unpaid orders ${stamp}`);
  const r = await continueRun(run.id);
  assert.equal(r.status, 'completed');
  assert.ok(failed >= 2);
  setLLM(null);
});

// ---------- 5. The workflow crashes halfway / gets stuck ----------
test('watchdog: a run left "running" is closed; fresh runs and runs waiting for a human are left alone', async () => {
  const mk = async (status, ago) => {
    const { rows } = await query(
      `INSERT INTO agent_runs (prompt, messages, provider, status, updated_at) VALUES ($1, '[]', 'mock', $2, now() - ($3::int * interval '1 minute')) RETURNING id`,
      [`watchdog ${stamp}`, status, ago],
    );
    runIds.push(rows[0].id);
    return rows[0].id;
  };
  const stuck = await mk('running', 120);
  const fresh = await mk('running', 1);
  const waiting = await mk('awaiting_approval', 600);
  const closed = await recoverStuckRuns({ staleMinutes: 10 });
  assert.ok(closed.includes(stuck));
  assert.ok(!closed.includes(fresh));
  assert.ok(!closed.includes(waiting));
  const { rows } = await query('SELECT id, status, summary, finished_at FROM agent_runs WHERE id = ANY($1)', [[stuck, fresh, waiting]]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by[stuck].status, 'failed');
  assert.match(by[stuck].summary, /interrupted/i);
  assert.ok(by[stuck].finished_at);
  assert.equal(by[fresh].status, 'running');
  assert.equal(by[waiting].status, 'awaiting_approval');
  const audit = await query(`SELECT 1 FROM audit_log WHERE action = 'run.recovered' AND entity_id = $1`, [String(stuck)]);
  assert.equal(audit.rows.length, 1);
  // Running it again changes nothing.
  assert.ok(!(await recoverStuckRuns({ staleMinutes: 10 })).includes(stuck));
});

test('every change to a run refreshes its activity time', async () => {
  const run = await newRun(`activity ${stamp}`);
  await query(`UPDATE agent_runs SET updated_at = now() - interval '2 hours' WHERE id = $1`, [run.id]);
  // the trigger overwrites it on any update, so this write puts it back to "now"
  await query(`UPDATE agent_runs SET phase = 'research' WHERE id = $1`, [run.id]);
  const { rows } = await query(`SELECT updated_at > now() - interval '1 minute' AS fresh FROM agent_runs WHERE id = $1`, [run.id]);
  assert.equal(rows[0].fresh, true);
});

// ---------- 6. A tool executes twice / Approve is clicked twice ----------
async function vipCustomer() {
  const { rows } = await query(`INSERT INTO customers (name, email, tier) VALUES ($1, $2, 'vip') RETURNING id`, [`Rel ${stamp}`, `rel-${stamp}-${Math.random().toString(36).slice(2, 8)}@example.com`]);
  return rows[0].id;
}

test('the same email requested twice in one run creates one approval; a repeated discount is refused', async () => {
  const run = await newRun(`twice ${stamp}`);
  const customerId = await vipCustomer();
  const draft = await query(`INSERT INTO email_outbox (customer_id, to_email, subject, body) VALUES ($1, 'x@example.com', 'Sorry', 'We are sorry.') RETURNING id`, [customerId]);
  const a = await runTool(run.id, 'send_email', { emailId: draft.rows[0].id });
  const b = await runTool(run.id, 'send_email', { emailId: draft.rows[0].id });
  assert.equal(a.status, 'pending_approval');
  assert.equal(b.approvalId, a.approvalId);
  assert.equal(b.duplicate, true);
  assert.equal((await query(`SELECT count(*)::int AS n FROM approvals WHERE run_id = $1`, [run.id])).rows[0].n, 1);
  // Discounts already had their own guardrail: a second request for the same customer is refused.
  const input = { customerId, percent: 10, reason: 'Late delivery apology' };
  assert.equal((await runTool(run.id, 'issue_discount', input)).status, 'pending_approval');
  const again = await runTool(run.id, 'issue_discount', input);
  assert.equal(again.ok, false);
  assert.match(again.error, /already waiting/);
  await query('DELETE FROM customers WHERE id = $1', [customerId]);
});

test('Approve pressed twice at the same moment: it runs once and the second press is told it is already decided', async () => {
  const run = await newRun(`double approve ${stamp}`);
  const customerId = await vipCustomer();
  const made = await runTool(run.id, 'issue_discount', { customerId, percent: 10, reason: 'Late delivery apology' });
  assert.equal(made.status, 'pending_approval');
  const token = await login('admin@example.com', 'Admin123!');
  const press = () => fetch(`${BASE}/approvals/${made.approvalId}/approve`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
  const results = await Promise.all([press(), press(), press()]);
  const codes = results.map((r) => r.status).sort();
  const bodies = await Promise.all(results.map((r) => r.json()));
  const successes = bodies.filter((b) => b.data && b.data.decision !== 'vote_recorded');
  const alreadyDone = bodies.filter((b) => b.error?.code === 'ALREADY_DECIDED');
  const codesIssued = await query('SELECT count(*)::int AS n FROM discount_codes WHERE run_id = $1', [run.id]);
  assert.equal(codesIssued.rows[0].n, 1, `codes issued: ${codesIssued.rows[0].n}`);
  assert.deepEqual(codes, [200, 409, 409]);
  assert.equal(successes.length, 1);
  assert.equal(alreadyDone.length, 2);
  await query('DELETE FROM customers WHERE id = $1', [customerId]);
});