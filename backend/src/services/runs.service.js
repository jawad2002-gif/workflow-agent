import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { offsetOf, buildPage } from '../utils/pagination.js';

export async function listRuns({ page, limit }) {
  const [count, data] = await Promise.all([
    query('SELECT count(*)::int AS total FROM agent_runs'),
    query(
      `SELECT r.id, r.prompt, r.status, r.summary, r.provider,
              r.created_at AS "createdAt", r.finished_at AS "finishedAt",
              (SELECT count(*)::int FROM agent_steps s WHERE s.run_id = r.id) AS "stepCount",
              (SELECT count(*)::int FROM approvals a WHERE a.run_id = r.id AND a.status = 'pending') AS "pendingApprovals"
         FROM agent_runs r
        ORDER BY r.created_at DESC
        LIMIT $1 OFFSET $2`,
      [limit, offsetOf({ page, limit })],
    ),
  ]);
  return buildPage(data.rows, count.rows[0].total, { page, limit });
}

export async function getRun(id) {
  const run = await query(
    `SELECT id, prompt, status, summary, provider,
            created_at AS "createdAt", finished_at AS "finishedAt"
       FROM agent_runs WHERE id = $1`,
    [id],
  );
  if (run.rows.length === 0) throw new AppError('Run not found', 404, 'RUN_NOT_FOUND');

  const [steps, approvals] = await Promise.all([
    query(
      `SELECT id, step_index AS "stepIndex", tool_name AS "toolName", input, output, status,
              duration_ms AS "durationMs", error, created_at AS "createdAt"
         FROM agent_steps WHERE run_id = $1 ORDER BY step_index`,
      [id],
    ),
    query(
      `SELECT id, step_id AS "stepId", action_type AS "actionType", payload, status,
              decided_by AS "decidedBy", decided_at AS "decidedAt", created_at AS "createdAt"
         FROM approvals WHERE run_id = $1 ORDER BY created_at`,
      [id],
    ),
  ]);

  return { ...run.rows[0], steps: steps.rows, approvals: approvals.rows };
}
