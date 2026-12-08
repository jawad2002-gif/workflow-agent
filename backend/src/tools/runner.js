import { pool, withTransaction } from '../db/pool.js';
import { logger } from '../utils/logger.js';
import { getTool } from './registry.js';
import { enforceGuardrails } from '../guardrails/enforce.js';
import { assessRisk } from '../agent/risk.js';
import { notifyInBackground } from '../services/notifications.service.js';
import { recordEvent, agentForTool } from '../agent/agents.js';
import { getRule, snapshot } from '../agent/routing.js';
import { recordAudit } from '../services/audit.service.js';

const formatZodError = (err) =>
  err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');

const elapsedMs = (start) => Math.round(performance.now() - start);

async function insertStep(db, args) {
  // Two lookups can finish at the same moment (workflows can run lookups in parallel), so the next
  // step number is handed out under a per-run lock. Otherwise both could pick the same number.
  const lockedInsert = async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`steps:${args.runId}`]);
    return insertStepRow(c, args);
  };
  return db === pool ? withTransaction(lockedInsert) : lockedInsert(db);
}

async function insertStepRow(db, { runId, toolName, input, output, status, durationMs, error, agent }) {
  const { rows } = await db.query(
    `INSERT INTO agent_steps (run_id, step_index, tool_name, input, output, status, duration_ms, error, agent)
     VALUES ($1, (SELECT COALESCE(MAX(step_index), 0) + 1 FROM agent_steps WHERE run_id = $1),
             $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, step_index AS "stepIndex"`,
    [
      runId,
      toolName,
      JSON.stringify(input ?? {}),
      output === undefined ? null : JSON.stringify(output),
      status,
      durationMs,
      error ?? null,
      agent ?? agentForTool(toolName),
    ],
  );
  return rows[0];
}

async function recordFailure(runId, toolName, input, message, durationMs, agent) {
  const step = await insertStep(pool, { runId, toolName, input, status: 'error', durationMs, error: message, agent });
  return { ok: false, status: 'error', ...step, error: message, durationMs };
}

/**
 * Low-risk action whose rule says "approve automatically": it runs now, and is still recorded as an
 * approval (decided by the policy, not a person), in the trace and in the audit log.
 */
async function autoApprove(runId, toolName, tool, input, { description, risk, rule, agent, started }) {
  let output = null;
  let error = null;
  try {
    output = await tool.execute(input, { runId });
  } catch (err) {
    error = err.message;
  }
  const durationMs = elapsedMs(started);
  return withTransaction(async (client) => {
    const step = await insertStep(client, {
      runId,
      toolName,
      input,
      output: output ?? undefined,
      status: error ? 'error' : 'success',
      durationMs,
      error,
      agent,
    });
    const { rows } = await client.query(
      `INSERT INTO approvals (run_id, step_id, action_type, payload, risk, policy, status, decided_by, decided_at, auto_approved)
       VALUES ($1, $2, $3, $4, $5, $6, 'approved', 'policy:auto', now(), true) RETURNING id`,
      [runId, step.id, toolName, JSON.stringify({ input, description }), JSON.stringify(risk), JSON.stringify(snapshot(rule))],
    );
    await recordAudit(client, {
      user: null,
      action: 'approval.auto_approved',
      entityType: 'approval',
      entityId: rows[0].id,
      details: { runId, actionType: toolName, level: risk.level, score: risk.score, ...(error ? { error } : {}) },
    });
    await recordEvent(runId, 'risk', 'risk.assessed', { approvalId: rows[0].id, tool: toolName, level: risk.level, score: risk.score }, client);
    await recordEvent(runId, 'risk', 'policy.auto_approved', { approvalId: rows[0].id, tool: toolName, level: risk.level }, client);
    if (error) return { ok: false, status: 'error', ...step, error, durationMs };
    return { ok: true, status: 'success', ...step, output: { ...output, approval: 'auto-approved (low risk)' }, durationMs };
  });
}

/**
 * Runs one tool call for an agent run.
 * - Validates input against the tool's strict schema
 * - Enforces the hard guardrails (per-run limits, discount cooldown)
 * - Measures duration and records the step in agent_steps (the execution trace)
 * - Safe tools run immediately; sensitive tools stop and create an approval request
 * - Before an approval is created, the Risk Agent scores the action
 * Errors are returned (not thrown) so the agent can read them and adapt.
 * opts.agent = the agent making the call (stored on the step).
 */
export async function runTool(runId, toolName, rawInput = {}, opts = {}) {
  const agent = opts.agent ?? agentForTool(toolName);
  const started = performance.now();
  const tool = getTool(toolName);

  if (!tool) {
    return recordFailure(runId, toolName, rawInput, `Unknown tool: ${toolName}`, elapsedMs(started), agent);
  }

  const parsed = tool.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return recordFailure(
      runId,
      toolName,
      rawInput,
      `Invalid input: ${formatZodError(parsed.error)}`,
      elapsedMs(started),
      agent,
    );
  }
  const input = parsed.data;

  try {
    await enforceGuardrails(runId, toolName, input);
    if (tool.precheck) await tool.precheck(input, { runId });

    if (tool.requiresApproval) {
      const description = await tool.describe(input);
      // Risk Agent: score the action before any human sees it. The level picks the approval rule.
      const risk = await assessRisk(toolName, input);
      const rule = await getRule(risk.level);
      if (rule.autoApprove) {
        return autoApprove(runId, toolName, tool, input, { description, risk, rule, agent, started });
      }
      const durationMs = elapsedMs(started);

      // The same request twice (the AI repeating itself, or a retry): one approval is enough.
      const same = await pool.query(
        `SELECT a.id, a.payload->>'description' AS description, s.id AS "stepId", s.step_index AS "stepIndex"
           FROM approvals a JOIN agent_steps s ON s.id = a.step_id
          WHERE a.run_id = $1 AND a.action_type = $2 AND a.status = 'pending' AND a.payload->'input' = $3::jsonb
          LIMIT 1`,
        [runId, toolName, JSON.stringify(input)],
      );
      if (same.rows[0]) {
        logger.info({ runId, tool: toolName }, 'Repeated request: using the approval that is already waiting');
        return { ok: true, status: 'pending_approval', id: same.rows[0].stepId, stepIndex: same.rows[0].stepIndex, approvalId: same.rows[0].id, description: same.rows[0].description, durationMs, duplicate: true };
      }

      const created = await withTransaction(async (client) => {
        const step = await insertStep(client, {
          runId,
          toolName,
          input,
          status: 'pending_approval',
          durationMs,
          agent,
        });
        const { rows } = await client.query(
          `INSERT INTO approvals (run_id, step_id, action_type, payload, risk, policy)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [runId, step.id, toolName, JSON.stringify({ input, description }), JSON.stringify(risk), JSON.stringify(snapshot(rule))],
        );
        await recordEvent(
          runId,
          'risk',
          'risk.assessed',
          { approvalId: rows[0].id, tool: toolName, level: risk.level, score: risk.score },
          client,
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
      // The approval is saved; now email the reviewers (in the background, never blocking the agent).
      notifyInBackground(created.approvalId);
      return created;
    }

    const output = await tool.execute(input, { runId });
    const durationMs = elapsedMs(started);
    const step = await insertStep(pool, { runId, toolName, input, output, status: 'success', durationMs, agent });
    return { ok: true, status: 'success', ...step, output, durationMs };
  } catch (err) {
    logger.warn({ tool: toolName, err: err.message }, 'Tool call failed');
    return recordFailure(runId, toolName, input, err.message, elapsedMs(started), agent);
  }
}
