// Step 7: the controls really work while a run is going (timeout, retry, parallel).
// The AI is replaced by a small script, so these tests never call a real AI service.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, query } from '../src/db/pool.js';
import { getLLM } from '../src/llm/index.js';
import { createRun, continueRun } from '../src/agent/agent.js';

let script = [];
getLLM().createMessage = async () => {
  const next = script.shift();
  return next ?? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done looking.' }] };
};
after(() => pool.end());

const use = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
async function go(limits, calls) {
  script = calls ? [{ stop_reason: 'tool_use', content: calls }] : [];
  const plan = { goal: 'test', requiresExecution: false, steps: [{ agent: 'research', task: 'look' }], fromWorkflow: true,
    limits: { allowedTools: [], maxDiscount: 0, executionAllowed: false, ...limits } };
  const run = await createRun('Which customers have not paid?', { plan });
  const out = await continueRun(run.id);
  const steps = (await query('SELECT tool_name, status FROM agent_steps WHERE run_id = $1 ORDER BY step_index', [run.id])).rows;
  const events = (await query("SELECT event FROM agent_events WHERE run_id = $1 AND event LIKE 'workflow.%'", [run.id])).rows.map((r) => r.event);
  const row = (await query('SELECT status, summary FROM agent_runs WHERE id = $1', [run.id])).rows[0];
  return { out, steps, events, row };
}
const bad = use('b', 'get_customer_profile', { customerId: 'not-a-uuid' });

test('without a retry control a failed lookup is tried once', async () => {
  const r = await go({}, [bad]);
  assert.equal(r.steps.filter((s) => s.tool_name === 'get_customer_profile').length, 1);
});

test('retry: a failed lookup is tried again, up to the set number', async () => {
  const r = await go({ retryAttempts: 3 }, [bad]);
  assert.equal(r.steps.filter((s) => s.tool_name === 'get_customer_profile').length, 3);
});

test('parallel: lookups that arrive together run together, and all are recorded', async () => {
  const r = await go({ parallel: true }, Array.from({ length: 8 }, (_, i) => use(`p${i}`, 'get_unpaid_orders')));
  assert.ok(r.events.includes('workflow.parallel'));
  assert.equal(r.steps.filter((s) => s.status === 'success').length, 8, 'no step may be lost or fail because of the overlap');
  assert.equal(new Set(r.steps.map((s) => s.tool_name)).size, 1);
});

test('timeout: a run that is out of time stops cleanly and says why', async () => {
  const r = await go({ timeoutSeconds: 0.001 }, [use('a', 'get_unpaid_orders')]);
  assert.equal(r.out.status, 'failed');
  assert.ok(r.events.includes('workflow.timeout'));
  assert.match(r.row.summary, /timed out/);
});

test('a generous timeout does not get in the way', async () => {
  const r = await go({ timeoutSeconds: 60 }, [use('a', 'get_unpaid_orders')]);
  assert.equal(r.out.status, 'completed');
  assert.deepEqual(r.events, []);
});