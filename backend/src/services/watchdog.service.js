// Closes runs that were left "running" with nobody working on them (server crash or restart).
// A run waiting for a human is "awaiting_approval", never "running", so it is not touched.
import { query } from '../db/pool.js';
import { logger } from '../utils/logger.js';
import { recordEvent } from '../agent/agents.js';
import { recordAudit } from './audit.service.js';

/**
 * staleMinutes: how long a run must have been silent. 0 = every running run (used at startup,
 * when this process has just started and so cannot be working on any of them).
 */
export async function recoverStuckRuns({ staleMinutes = 10 } = {}) {
  const { rows } = await query(
    `UPDATE agent_runs
        SET status = 'failed', finished_at = now(),
            summary = $2
      WHERE status = 'running' AND updated_at <= now() - ($1::int * interval '1 minute')
      RETURNING id, phase`,
    [staleMinutes, 'Stopped: the run was interrupted (the server restarted or stopped answering). Start it again; nothing was sent without approval.'],
  );
  for (const r of rows) {
    await recordEvent(r.id, 'system', 'run.recovered', { phase: r.phase, staleMinutes });
    await recordAudit(null, { user: null, action: 'run.recovered', entityType: 'run', entityId: r.id, details: { phase: r.phase } }).catch(() => {});
  }
  if (rows.length) logger.warn({ runs: rows.map((r) => r.id) }, 'Closed runs that were stuck');
  return rows.map((r) => r.id);
}

/** Runs once now (at startup) and then every minute. Returns a function that stops it. */
export function startWatchdog({ staleMinutes }) {
  recoverStuckRuns({ staleMinutes: 0 }).catch((err) => logger.error({ err }, 'Startup recovery failed'));
  const timer = setInterval(() => {
    recoverStuckRuns({ staleMinutes }).catch((err) => logger.error({ err }, 'Watchdog failed'));
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}