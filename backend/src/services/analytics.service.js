import { query } from '../db/pool.js';

const round = (n, digits = 0) => (n === null || n === undefined ? null : Number(Number(n).toFixed(digits)));

/**
 * Operational numbers for the dashboard: how people decide, how fast tools run,
 * how many emails go out and how often the safety rules trigger.
 */
export async function getAnalytics({ days = 7 } = {}) {
  const span = Math.min(Math.max(Number(days) || 7, 1), 90);

  const [approvals, tools, runs, emails, security, daily, agentSteps, agentEvents, riskLevels] = await Promise.all([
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
    // One row per day: runs started, how they ended, and approval decisions made that day.
    query(
      `WITH days AS (
         SELECT d::date AS day
           FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') AS d
       ),
       r AS (
         SELECT created_at::date AS day,
                count(*)::int AS runs,
                count(*) FILTER (WHERE status = 'completed')::int AS completed,
                count(*) FILTER (WHERE status = 'failed')::int AS failed
           FROM agent_runs
          WHERE created_at >= current_date - ($1::int - 1)
          GROUP BY 1
       ),
       req AS (
         SELECT created_at::date AS day, count(*)::int AS requested
           FROM approvals
          WHERE created_at >= current_date - ($1::int - 1)
          GROUP BY 1
       ),
       dec AS (
         SELECT decided_at::date AS day,
                count(*) FILTER (WHERE status = 'approved')::int AS approved,
                count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
                avg(EXTRACT(EPOCH FROM (decided_at - created_at))) AS avg_decision_seconds
           FROM approvals
          WHERE decided_at >= current_date - ($1::int - 1)
          GROUP BY 1
       )
       SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
              coalesce(r.runs, 0) AS runs,
              coalesce(r.completed, 0) AS completed,
              coalesce(r.failed, 0) AS failed,
              coalesce(req.requested, 0) AS requested,
              coalesce(dec.approved, 0) AS approved,
              coalesce(dec.rejected, 0) AS rejected,
              dec.avg_decision_seconds
         FROM days
         LEFT JOIN r   ON r.day = days.day
         LEFT JOIN req ON req.day = days.day
         LEFT JOIN dec ON dec.day = days.day
        ORDER BY days.day`,
      [span],
    ),
    // Multi-agent: tool calls per agent, events per agent, and Risk Agent levels.
    query(
      `SELECT agent, count(*)::int AS calls,
              count(*) FILTER (WHERE status = 'error')::int AS errors,
              round(avg(duration_ms))::int AS avg_ms
         FROM agent_steps WHERE agent IS NOT NULL GROUP BY agent`,
    ),
    query(
      `SELECT agent, event, count(*)::int AS n,
              count(*) FILTER (WHERE details->>'verdict' = 'passed')::int AS passed
         FROM agent_events GROUP BY agent, event`,
    ),
    query(
      `SELECT risk->>'level' AS level, count(*)::int AS n, round(avg((risk->>'score')::numeric))::int AS avg_score
         FROM approvals WHERE risk IS NOT NULL GROUP BY 1`,
    ),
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
    daily: daily.rows.map((d) => ({
      day: d.day,
      runs: d.runs,
      completed: d.completed,
      failed: d.failed,
      requested: d.requested,
      approved: d.approved,
      rejected: d.rejected,
      avgDecisionSeconds: round(d.avg_decision_seconds),
    })),
    agents: {
      steps: agentSteps.rows.map((r) => ({ agent: r.agent, calls: r.calls, errors: r.errors, avgMs: r.avg_ms })),
      events: agentEvents.rows.map((r) => ({ agent: r.agent, event: r.event, n: r.n, passed: r.passed })),
      risk: riskLevels.rows.map((r) => ({ level: r.level, n: r.n, avgScore: r.avg_score })),
    },
    days: span,
  };
}
