import { pool, query } from '../db/pool.js';
import { createRun, continueRun } from '../agent/agent.js';
import { listApprovals, decideApproval } from '../services/approvals.service.js';

const prompt =
  process.argv[2] ??
  'Check orders delayed more than 48 hours, verify the payment status of each, ' +
    'and prepare apology drafts with a 10% discount for VIP customers only.';

try {
  const run = await createRun(prompt);
  console.log(`Run ${run.id} started (provider: ${run.provider})`);

  let result = await continueRun(run.id);
  console.log('After first pass:', result.status);

  let round = 0;
  while (result.status === 'awaiting_approval' && round < 5) {
    round++;
    const { data: pending } = await listApprovals({ page: 1, limit: 50, status: 'pending', runId: run.id });
    pending.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    console.log(`\nRound ${round}: ${pending.length} approval(s) waiting`);

    for (let i = 0; i < pending.length; i++) {
      const a = pending[i];
      const reject = i === pending.length - 1 && pending.length > 1; // reject the last one on purpose
      const decision = reject ? 'rejected' : 'approved';
      const r = await decideApproval(a.id, decision, 'smoke-test');
      console.log(`  ${decision.toUpperCase()}: ${a.payload.description}  (remaining: ${r.remaining})`);

      if (r.resumeRunId) result = await continueRun(r.resumeRunId);
    }
  }

  const { rows: [final] } = await query('SELECT status, summary FROM agent_runs WHERE id = $1', [run.id]);
  console.log(`\nFinal run status: ${final.status}`);
  console.log(`Summary: ${final.summary}`);

  console.log('\nExecution trace:');
  const { rows: trace } = await query(
    `SELECT step_index AS "#", tool_name AS tool, status, duration_ms AS ms, left(error, 40) AS error
       FROM agent_steps WHERE run_id = $1 ORDER BY step_index`,
    [run.id],
  );
  console.table(trace);

  const { rows: [proof] } = await query(
    `SELECT (SELECT count(*)::int FROM email_outbox WHERE run_id = $1 AND status = 'sent') AS "emailsSent",
            (SELECT count(*)::int FROM discount_codes WHERE run_id = $1) AS "discountsIssued",
            (SELECT count(*)::int FROM approvals WHERE run_id = $1 AND status = 'approved') AS approved,
            (SELECT count(*)::int FROM approvals WHERE run_id = $1 AND status = 'rejected') AS rejected`,
    [run.id],
  );
  console.log('Proof (actions match human decisions):', proof);
} finally {
  await pool.end();
}
