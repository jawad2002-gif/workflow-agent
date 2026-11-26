import { pool, query } from '../db/pool.js';
import { createRun, continueRun } from '../agent/agent.js';
import { toolSchemasForLLM } from '../tools/registry.js';

const prompt =
  process.argv[2] ??
  'Check orders delayed more than 48 hours, verify the payment status of each, ' +
    'and prepare apology drafts with a 10% discount for VIP customers only.';

try {
  console.log('Sample tool schema sent to the LLM:');
  console.log(JSON.stringify(toolSchemasForLLM()[0], null, 2));

  const run = await createRun(prompt);
  console.log(`\nRun ${run.id} started with provider "${run.provider}"`);
  console.log(`Prompt: ${prompt}\n`);

  const result = await continueRun(run.id);
  console.log('Result:', result);

  const { rows: [r] } = await query('SELECT status, summary FROM agent_runs WHERE id = $1', [run.id]);
  console.log('Run status:', r.status);
  console.log('Summary:', r.summary ?? '(not finished yet, waiting for approval)');

  console.log('\nExecution trace:');
  const { rows: trace } = await query(
    `SELECT step_index AS "#", tool_name AS tool, status, duration_ms AS ms, left(error, 45) AS error
       FROM agent_steps WHERE run_id = $1 ORDER BY step_index`,
    [run.id],
  );
  console.table(trace);

  console.log('Pending approvals:');
  const { rows: approvals } = await query(
    `SELECT action_type AS action, payload->>'description' AS description
       FROM approvals WHERE run_id = $1 AND status = 'pending' ORDER BY created_at`,
    [run.id],
  );
  console.table(approvals);

  const { rows: [safety] } = await query(
    `SELECT (SELECT count(*)::int FROM email_outbox WHERE run_id = $1 AND status = 'sent') AS "emailsSent",
            (SELECT count(*)::int FROM discount_codes WHERE run_id = $1) AS "discountsIssued"`,
    [run.id],
  );
  console.log('Safety check (must be 0 and 0 before approval):', safety);
} finally {
  await pool.end();
}
