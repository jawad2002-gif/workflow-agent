import 'dotenv/config';
import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { loadLimits, checkRunLimits } from './policy.js';

export const limits = loadLimits();

/**
 * Runs before every tool call. Throws an AppError when a hard limit is hit.
 * The runner turns that error into a tool result, so the agent reads it and adapts.
 */
export async function enforceGuardrails(runId, toolName, input) {
  const { rows } = await query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE tool_name = 'send_email'
                               AND status IN ('pending_approval', 'success'))::int AS send_email,
            count(*) FILTER (WHERE tool_name = 'issue_discount'
                               AND status IN ('pending_approval', 'success'))::int AS issue_discount,
            count(*) FILTER (WHERE tool_name = 'send_to_system'
                               AND status IN ('pending_approval', 'success'))::int AS send_to_system
       FROM agent_steps WHERE run_id = $1`,
    [runId],
  );

  const blocked = checkRunLimits({ toolName, counts: rows[0], limits });
  if (blocked) throw new AppError(blocked.message, 409, blocked.code);

  if (toolName === 'issue_discount') {
    // One discount per customer per cooldown period, counting codes already issued AND requests still waiting.
    const recent = await query(
      `SELECT 1 FROM discount_codes
        WHERE customer_id = $1 AND created_at > now() - make_interval(days => $2)
        LIMIT 1`,
      [input.customerId, limits.discountCooldownDays],
    );
    if (recent.rowCount > 0) {
      throw new AppError(
        `Guardrail: this customer already received a discount in the last ${limits.discountCooldownDays} days. Do not request another.`,
        409,
        'GUARDRAIL_DISCOUNT_RECENT',
      );
    }
    const waiting = await query(
      `SELECT 1 FROM approvals
        WHERE action_type = 'issue_discount' AND status = 'pending'
          AND payload->'input'->>'customerId' = $1
        LIMIT 1`,
      [input.customerId],
    );
    if (waiting.rowCount > 0) {
      throw new AppError(
        'Guardrail: a discount for this customer is already waiting for approval. Do not request another.',
        409,
        'GUARDRAIL_DISCOUNT_PENDING',
      );
    }
  }
}