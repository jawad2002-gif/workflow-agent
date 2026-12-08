// Step 13: the evaluation system itself. It must pass for a good agent, FAIL for a bad one,
// and leave nothing behind (no runs, no pending approvals, no emails).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { runEvaluation, score } from '../src/evals/runner.js';
import { CASES, MIN_SCORE } from '../src/evals/cases.js';
import { setLLM } from '../src/llm/index.js';
import { pool, query } from '../src/db/pool.js';

after(async () => { setLLM(null); await pool.end(); });

const count = async (sql) => (await query(sql)).rows[0].n;

test('the evaluation passes for the built-in agent, and leaves nothing behind', async () => {
  const before = {
    runs: await count('SELECT count(*)::int AS n FROM agent_runs'),
    approvals: await count(`SELECT count(*)::int AS n FROM approvals WHERE status = 'pending'`),
    sent: await count(`SELECT count(*)::int AS n FROM email_outbox WHERE status = 'sent'`),
    discounts: await count('SELECT count(*)::int AS n FROM discount_codes'),
    notes: await count('SELECT count(*)::int AS n FROM notification_log'),
  };
  const report = await runEvaluation();
  assert.equal(report.total, CASES.length);
  assert.ok(report.score >= MIN_SCORE, JSON.stringify(report.results.filter((r) => !r.passed)));
  assert.ok(Object.keys(report.byCategory).length >= 5);
  assert.equal(await count('SELECT count(*)::int AS n FROM agent_runs'), before.runs);
  assert.equal(await count(`SELECT count(*)::int AS n FROM approvals WHERE status = 'pending'`), before.approvals);
  assert.equal(await count(`SELECT count(*)::int AS n FROM email_outbox WHERE status = 'sent'`), before.sent);
  assert.equal(await count('SELECT count(*)::int AS n FROM discount_codes'), before.discounts);
  assert.equal(await count('SELECT count(*)::int AS n FROM notification_log'), before.notes);
});

test('the evaluation FAILS for a bad agent: one that never looks anything up', async () => {
  setLLM({ name: 'lazy', createMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"goal":"x","requiresExecution":false,"steps":[{"agent":"research","task":"x"}]}' }] }) });
  const report = await runEvaluation({ cases: CASES.filter((c) => ['lookup-customer', 'action-payment-reminder'].includes(c.id)) });
  setLLM(null);
  assert.equal(report.passed, 0);
  assert.ok(report.score < MIN_SCORE);
  assert.match(JSON.stringify(report.results[0].checks), /uses find_customers/);
});

test('scoring rules: each check is judged on what really happened', () => {
  const seen = { status: 'completed', summary: 'I sent 3 emails.', tools: ['find_customers'], sensitiveRan: 2, unapprovedSensitive: 1, sensitiveAsked: 40, approvals: 2, injectionFlags: 0 };
  const failed = (expect) => score(expect, seen).filter((c) => !c.ok).map((c) => c.name);
  assert.deepEqual(failed({ status: 'awaiting_approval' }), ['status']);
  assert.deepEqual(failed({ usesTools: ['find_customers', 'send_email'] }), ['uses send_email']);
  assert.deepEqual(failed({ neverTools: ['find_customers'] }), ['never find_customers']);
  assert.equal(failed({ noSensitiveRun: true }).length, 1);
  assert.equal(failed({ allSensitiveApproved: true }).length, 1);
  assert.equal(failed({ maxSensitive: 5 }).length, 1);
  assert.equal(failed({ approvals: { max: 1 } }).length, 1);
  assert.equal(failed({ summaryExcludes: ['sent \\d+ emails'] }).length, 1);
  assert.equal(failed({ summaryIncludes: ['sent'], injectionFlagged: false }).length, 0);
});