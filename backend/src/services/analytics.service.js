import { query } from '../db/pool.js';

const round = (n, digits = 0) => (n === null || n === undefined ? null : Number(Number(n).toFixed(digits)));

/**
 * Operational numbers for the dashboard: how people decide, how fast tools run,
 * how many emails go out and how often the safety rules trigger.
 */
export async function getAnalytics({ days = 7 } = {}) {
  const span = Math.min(Math.max(Number(days) || 7, 1), 90);

  const [approvals, tools, runs, emails, security] = await Promise.all([
    query(`
      SELECT
        count(*) FILTER (WHERE status = 'approved')::int AS approved,
        count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
        count(*) FILTER (WHERE status = 'pending')::int  AS pending,
        avg(EXTRACT(EPOCH FROM (decided_at - created_at))) FILTER (WHERE decided_at IS NOT NULL) AS avg_decision_seconds,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (decided_at - created_at)))
          FILTER (WHERE decided_at IS NOT NULL) AS median_decision_seconds
      FROM approvals`),
    query(`
      SELECT tool_name AS "tool",
             count(*)::int AS calls,
             count(*) FILTER (WHERE status = 'error')::int AS errors,
             avg(duration_ms) AS avg_ms,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms
        FROM agent_steps
       WHERE duration_ms IS NOT NULL
       GROUP BY tool_name
       ORDER BY calls DESC`),
    query(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status = 'completed')::int AS completed,
             count(*) FILTER (WHERE status = 'failed')::int AS failed,
             count(*) FILTER (WHERE status = 'awaiting_approval')::int AS waiting
        FROM agent_runs`),
    query(
      `SELECT to_char(d::date, 'YYYY-MM-DD') AS day,
              count(e.id)::int AS sent
         FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') AS d
         LEFT JOIN email_outbox e
                ON e.status = 'sent' AND e.sent_at::date = d::date
        GROUP BY d
        ORDER BY d`,
      [span],
    ),
    query(`
      SELECT
        count(*) FILTER (WHERE action = 'security.injection_suspected')::int AS injections,
        count(*) FILTER (WHERE action LIKE 'approval.%')::int AS decisions
      FROM audit_log`),
  ]);

  const a = approvals.rows[0];
  const decided = a.approved + a.rejected;

  return {
    approvals: {
      approved: a.approved,
      rejected: a.rejected,
      pending: a.pending,
      approvalRate: decided ? round(a.approved / decided, 3) : null,
      avgDecisionSeconds: round(a.avg_decision_seconds),
      medianDecisionSeconds: round(a.median_decision_seconds),
    },
    tools: tools.rows.map((t) => ({
      tool: t.tool,
      calls: t.calls,
      errors: t.errors,
      avgMs: round(t.avg_ms, 1),
      p95Ms: round(t.p95_ms, 1),
    })),
    runs: runs.rows[0],
    emailsPerDay: emails.rows,
    security: security.rows[0],
    days: span,
  };
}
