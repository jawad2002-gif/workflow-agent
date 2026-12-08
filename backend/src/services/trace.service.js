import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';

export async function getRunTrace(runId) {
  const run = await query(
    `SELECT id, prompt, status, summary, provider, phase, plan, analysis, review,
            created_at AS "createdAt", finished_at AS "finishedAt"
       FROM agent_runs WHERE id = $1`,
    [runId],
  );
  if (run.rows.length === 0) throw new AppError('Run not found', 404, 'RUN_NOT_FOUND');

  const { rows: steps } = await query(
    `SELECT s.id, s.step_index AS "stepIndex", s.tool_name AS "toolName",
            s.input, s.output, s.status, s.duration_ms AS "durationMs", s.error, s.agent, a.risk,
            s.created_at AS "createdAt",
            ROUND(EXTRACT(EPOCH FROM (s.created_at - r.created_at)) * 1000)::int AS "offsetMs",
            a.id AS "approvalId", a.decided_by AS "decidedBy", a.decided_at AS "decidedAt",
            ROUND(EXTRACT(EPOCH FROM (a.decided_at - a.created_at)) * 1000)::int AS "approvalWaitMs"
       FROM agent_steps s
       JOIN agent_runs r ON r.id = s.run_id
       LEFT JOIN approvals a ON a.step_id = s.id
      WHERE s.run_id = $1
      ORDER BY s.step_index`,
    [runId],
  );

  // What each agent did, in order (Planner, Research, Analysis, Execution, Risk, Reviewer).
  const { rows: events } = await query(
    `SELECT id, agent, event, details, created_at AS "createdAt"
       FROM agent_events WHERE run_id = $1 ORDER BY id`,
    [runId],
  );

  const r = run.rows[0];
  const byStatus = {};
  let toolTimeMs = 0;
  let humanWaitMs = 0;
  for (const s of steps) {
    byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
    toolTimeMs += s.durationMs ?? 0;
    humanWaitMs += s.approvalWaitMs ?? 0;
  }

  const end = r.finishedAt ? new Date(r.finishedAt) : new Date();
  const wallClockMs = end - new Date(r.createdAt);

  return {
    run: r,
    totals: {
      steps: steps.length,
      byStatus,
      toolTimeMs,
      humanWaitMs,
      wallClockMs,
      isFinished: Boolean(r.finishedAt),
    },
    steps,
    events,
  };
}

export async function getToolStats() {
  const { rows } = await query(
    `SELECT tool_name AS "toolName",
            count(*)::int AS calls,
            (count(*) FILTER (WHERE status = 'success'))::int AS success,
            (count(*) FILTER (WHERE status = 'error'))::int AS errors,
            (count(*) FILTER (WHERE status = 'pending_approval'))::int AS "pendingApproval",
            (count(*) FILTER (WHERE status = 'rejected'))::int AS rejected,
            ROUND(AVG(duration_ms))::int AS "avgMs",
            ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms))::int AS "p95Ms",
            MAX(duration_ms)::int AS "maxMs"
       FROM agent_steps
      GROUP BY tool_name
      ORDER BY calls DESC`,
  );
  return rows;
}

export async function getOverview() {
  const [runs, counts] = await Promise.all([
    query(`SELECT status, count(*)::int AS n FROM agent_runs GROUP BY status`),
    query(
      `SELECT (SELECT count(*)::int FROM agent_runs) AS "totalRuns",
              (SELECT count(*)::int FROM agent_steps) AS "totalSteps",
              (SELECT count(*)::int FROM approvals WHERE status = 'pending') AS "pendingApprovals",
              (SELECT count(*)::int FROM email_outbox WHERE status = 'sent') AS "emailsSent",
              (SELECT count(*)::int FROM email_outbox WHERE status = 'draft') AS "emailDrafts",
              (SELECT count(*)::int FROM discount_codes) AS "discountsIssued",
              (SELECT count(*)::int FROM orders
                WHERE status IN ('pending', 'processing')
                  AND created_at < now() - interval '48 hours') AS "delayedOrders"`,
    ),
  ]);

  const runsByStatus = {};
  for (const r of runs.rows) runsByStatus[r.status] = r.n;
  return { ...counts.rows[0], runsByStatus };
}
