import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { runTool } from '../tools/runner.js';
import { toolSchemasForLLM } from '../tools/registry.js';
import { getLLM } from '../llm/index.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { scanForInjection, SECURITY_NOTICE } from '../guardrails/policy.js';
import { recordAudit } from '../services/audit.service.js';

const MAX_TURNS = 12;

export async function createRun(prompt) {
  const llm = getLLM();
  const { rows } = await query(
    `INSERT INTO agent_runs (prompt, messages, provider)
     VALUES ($1, $2, $3)
     RETURNING id, prompt, status, provider, created_at AS "createdAt"`,
    [prompt, JSON.stringify([{ role: 'user', content: prompt }]), llm.name],
  );
  return rows[0];
}

async function saveState(runId, messages, pendingTurn = null) {
  await query('UPDATE agent_runs SET messages = $2, pending_turn = $3 WHERE id = $1', [
    runId,
    JSON.stringify(messages),
    pendingTurn ? JSON.stringify(pendingTurn) : null,
  ]);
}

async function finishRun(runId, status, summary) {
  await query('UPDATE agent_runs SET status = $2, summary = $3, finished_at = now() WHERE id = $1', [
    runId,
    status,
    summary,
  ]);
}

/**
 * Data returned by tools can contain text written by third parties (customer names, notes).
 * If it looks like instructions, record it in the audit log and warn the model inside the result.
 */
async function guardToolOutput(runId, toolName, output) {
  const hits = scanForInjection(JSON.stringify(output));
  if (hits.length === 0) return output;

  logger.warn({ runId, tool: toolName, patterns: hits }, 'Possible prompt injection in tool result');
  try {
    await recordAudit(null, {
      user: null,
      action: 'security.injection_suspected',
      entityType: 'run',
      entityId: runId,
      details: { tool: toolName, patterns: hits },
    });
  } catch (err) {
    logger.error({ err }, 'Could not write the injection audit entry');
  }
  return { ...output, _securityNotice: SECURITY_NOTICE };
}

/**
 * Runs the agent loop until the model finishes or a human approval is needed.
 * Returns { status: 'completed' | 'awaiting_approval' | 'failed' }.
 */
export async function continueRun(runId) {
  const { rows } = await query('SELECT status, messages FROM agent_runs WHERE id = $1', [runId]);
  if (rows.length === 0) throw new AppError('Run not found', 404, 'RUN_NOT_FOUND');
  if (rows[0].status !== 'running') {
    throw new AppError(`Run is ${rows[0].status}, not running`, 409, 'RUN_NOT_RUNNING');
  }

  const llm = getLLM();
  const tools = toolSchemasForLLM();
  const messages = rows[0].messages;

  try {
    for (let turn = 1; turn <= MAX_TURNS; turn++) {
      const response = await llm.createMessage({ system: SYSTEM_PROMPT, messages, tools });
      messages.push({ role: 'assistant', content: response.content });

      const toolUses = response.content.filter((b) => b.type === 'tool_use');

      if (response.stop_reason !== 'tool_use' || toolUses.length === 0) {
        const summary = response.content
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim();
        await saveState(runId, messages);
        await finishRun(runId, 'completed', summary || 'Done.');
        return { status: 'completed' };
      }

      const results = [];
      let needsApproval = false;

      for (const tu of toolUses) {
        const r = await runTool(runId, tu.name, tu.input);

        if (r.status === 'pending_approval') {
          needsApproval = true;
          results.push({ toolUseId: tu.id, approvalId: r.approvalId, content: null, isError: false });
        } else {
          const output = r.ok ? await guardToolOutput(runId, tu.name, r.output) : null;
          results.push({
            toolUseId: tu.id,
            approvalId: null,
            content: JSON.stringify(r.ok ? output : { error: r.error }),
            isError: !r.ok,
          });
        }
      }

      if (needsApproval) {
        // Pause here. The approval service fills in the pending results after a human decides.
        await saveState(runId, messages, results);
        // Only now is the whole turn recorded, so only now is the run really waiting for humans.
        await query(`UPDATE agent_runs SET status = 'awaiting_approval' WHERE id = $1`, [runId]);
        logger.info({ runId }, 'Run paused: waiting for human approval');
        return { status: 'awaiting_approval' };
      }

      messages.push({
        role: 'user',
        content: results.map((r) => ({
          type: 'tool_result',
          tool_use_id: r.toolUseId,
          content: r.content,
          ...(r.isError ? { is_error: true } : {}),
        })),
      });
      await saveState(runId, messages);
    }

    await finishRun(runId, 'failed', `Stopped: exceeded ${MAX_TURNS} turns`);
    return { status: 'failed' };
  } catch (err) {
    logger.error({ err, runId }, 'Agent run failed');
    await finishRun(runId, 'failed', err.message);
    return { status: 'failed' };
  }
}
