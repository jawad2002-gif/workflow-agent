import { pool, withTransaction } from '../db/pool.js';
import { logger } from '../utils/logger.js';
import { getTool } from './registry.js';
import { enforceGuardrails } from '../guardrails/enforce.js';

const formatZodError = (err) =>
  err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');

const elapsedMs = (start) => Math.round(performance.now() - start);

async function insertStep(db, { runId, toolName, input, output, status, durationMs, error }) {
  const { rows } = await db.query(
    `INSERT INTO agent_steps (run_id, step_index, tool_name, input, output, status, duration_ms, error)
     VALUES ($1, (SELECT COALESCE(MAX(step_index), 0) + 1 FROM agent_steps WHERE run_id = $1),
             $2, $3, $4, $5, $6, $7)
     RETURNING id, step_index AS "stepIndex"`,
    [
      runId,
      toolName,
      JSON.stringify(input ?? {}),
      output === undefined ? null : JSON.stringify(output),
      status,
      durationMs,
      error ?? null,
    ],
  );
  return rows[0];
}

async function recordFailure(runId, toolName, input, message, durationMs) {
  const step = await insertStep(pool, { runId, toolName, input, status: 'error', durationMs, error: message });
  return { ok: false, status: 'error', ...step, error: message, durationMs };
}

/**
 * Runs one tool call for an agent run.
 * - Validates input against the tool's strict schema
 * - Enforces the hard guardrails (per-run limits, discount cooldown)
 * - Measures duration and records the step in agent_steps (the execution trace)
 * - Safe tools run immediately; sensitive tools stop and create an approval request
 * Errors are returned (not thrown) so the agent can read them and adapt.
 */
export async function runTool(runId, toolName, rawInput = {}) {
  const started = performance.now();
  const tool = getTool(toolName);

  if (!tool) {
    return recordFailure(runId, toolName, rawInput, `Unknown tool: ${toolName}`, elapsedMs(started));
  }

  const parsed = tool.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return recordFailure(
      runId,
      toolName,
      rawInput,
      `Invalid input: ${formatZodError(parsed.error)}`,
      elapsedMs(started),
    );
  }
  const input = parsed.data;

  try {
    await enforceGuardrails(runId, toolName, input);
    if (tool.precheck) await tool.precheck(input, { runId });

    if (tool.requiresApproval) {
      const description = await tool.describe(input);
      const durationMs = elapsedMs(started);

      return await withTransaction(async (client) => {
        const step = await insertStep(client, {
          runId,
          toolName,
          input,
          status: 'pending_approval',
          durationMs,
        });
        const { rows } = await client.query(
          `INSERT INTO approvals (run_id, step_id, action_type, payload)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [runId, step.id, toolName, JSON.stringify({ input, description })],
        );
        return {
          ok: true,
          status: 'pending_approval',
          ...step,
          approvalId: rows[0].id,
          description,
          durationMs,
        };
      });
    }

    const output = await tool.execute(input, { runId });
    const durationMs = elapsedMs(started);
    const step = await insertStep(pool, { runId, toolName, input, output, status: 'success', durationMs });
    return { ok: true, status: 'success', ...step, output, durationMs };
  } catch (err) {
    logger.warn({ tool: toolName, err: err.message }, 'Tool call failed');
    return recordFailure(runId, toolName, input, err.message, elapsedMs(started));
  }
}
