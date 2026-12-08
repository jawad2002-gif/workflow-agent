import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { runTool } from '../tools/runner.js';
import { toolSchemasForLLM } from '../tools/registry.js';
import { getLLM } from '../llm/index.js';
import { SYSTEM_PROMPT, RESEARCH_PROMPT, EXECUTION_PROMPT } from './prompt.js';
import { scanForInjection, SECURITY_NOTICE } from '../guardrails/policy.js';
import { recordAudit } from '../services/audit.service.js';
import { AGENTS, agentForTool, recordEvent } from './agents.js';
import { runPlanner, runAnalysis, runReviewer } from './thinkers.js';
import { rememberRun } from '../services/knowledge.service.js';

// Multi-agent run, one phase per agent:
//   planning  -> Planner Agent writes the plan
//   research  -> Research Agent reads data (read-only tools)
//   analysis  -> Analysis Agent turns the data into findings
//   execution -> Execution Agent drafts and requests actions; the Risk Agent scores each one and
//                the run pauses for human approval, then resumes here
//   review    -> Reviewer Agent checks the result against the records
// Research and Execution share one conversation, which is the run's working memory.
// Runs created before agents existed have phase NULL and continue as a single agent ("legacy").

const MAX_TURNS = { research: 8, execution: 10, legacy: 12 };

// tools = what the agent may use (enforced below). shown = tool definitions sent to the model:
// execution sees all definitions because the shared conversation already contains research calls.
const WORKERS = {
  research: { prompt: RESEARCH_PROMPT, tools: AGENTS.research.tools, shown: AGENTS.research.tools },
  execution: { prompt: EXECUTION_PROMPT, tools: AGENTS.execution.tools, shown: null },
  legacy: { prompt: SYSTEM_PROMPT, tools: null, shown: null },
};

// opts.plan: a ready-made plan (from a visual workflow). The Planner is skipped and the plan's
// limits are enforced. opts.workflowId / workflowVersion: which workflow started this run.
export async function createRun(prompt, opts = {}) {
  const llm = getLLM();
  const { plan = null, workflowId = null, workflowVersion = null, startedBy = null } = opts;
  const { rows } = await query(
    `INSERT INTO agent_runs (prompt, messages, provider, phase, plan, workflow_id, workflow_version, started_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, prompt, status, provider, phase, created_at AS "createdAt"`,
    [
      prompt,
      JSON.stringify([{ role: 'user', content: prompt }]),
      llm.name,
      plan ? 'research' : 'planning',
      plan ? JSON.stringify(plan) : null,
      workflowId,
      workflowVersion,
      startedBy,
    ],
  );
  if (plan) {
    await recordEvent(rows[0].id, 'planner', 'plan.created', {
      steps: plan.steps.length,
      requiresExecution: plan.requiresExecution,
      fromWorkflow: true,
    });
  }
  return rows[0];
}

async function saveState(runId, messages, pendingTurn = null) {
  await query('UPDATE agent_runs SET messages = $2, pending_turn = $3 WHERE id = $1', [
    runId,
    JSON.stringify(messages),
    pendingTurn ? JSON.stringify(pendingTurn) : null,
  ]);
}

const setPhase = (runId, phase) => query('UPDATE agent_runs SET phase = $2 WHERE id = $1', [runId, phase]);

async function finishRun(runId, status, summary, phase = null) {
  await query(
    `UPDATE agent_runs SET status = $2, summary = $3, finished_at = now(), phase = COALESCE($4, phase) WHERE id = $1`,
    [runId, status, summary, phase],
  );
  // Long-term memory: keep a short summary of every finished run.
  if (status === 'completed' || status === 'failed') await rememberRun(runId);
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

const textOf = (content) =>
  content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();

/**
 * Tool-calling loop for one worker agent (research, execution, or legacy).
 * Returns one of:
 *   { outcome: 'answered', text }   the agent stopped and wrote its report or summary
 *   { outcome: 'handoff' }          the research agent asked for an execution tool: research is over
 *   { outcome: 'paused' }           waiting for human approval
 *   { outcome: 'failed', text }
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A workflow's Timeout control. It counts the time the agents spend working in one go; time spent
// waiting for a person to approve is not counted (the clock restarts when the run resumes).
class TimeoutStop extends Error {}
function withDeadline(promise, deadline) {
  if (!deadline) return promise;
  const left = deadline - Date.now();
  if (left <= 0) return Promise.reject(new TimeoutStop());
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new TimeoutStop()), left); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

async function workerLoop(runId, messages, agent, limits = null) {
  const llm = getLLM();
  const worker = WORKERS[agent];
  const allowed = worker.tools ? new Set(worker.tools) : null;
  const tools = toolSchemasForLLM(worker.shown);
  const deadline = limits?.timeoutSeconds ? Date.now() + limits.timeoutSeconds * 1000 : null;
  const timedOut = async () => {
    await recordEvent(runId, agent, 'workflow.timeout', { seconds: limits.timeoutSeconds });
    return { outcome: 'failed', text: `Stopped: the workflow timed out after ${limits.timeoutSeconds} seconds` };
  };

  for (let turn = 1; turn <= MAX_TURNS[agent]; turn++) {
    let response;
    try {
      response = await withDeadline(llm.createMessage({ system: worker.prompt, messages, tools }), deadline);
    } catch (err) {
      if (err instanceof TimeoutStop) return timedOut();
      throw err;
    }
    const toolUses = response.content.filter((b) => b.type === 'tool_use');

    if (response.stop_reason !== 'tool_use' || toolUses.length === 0) {
      messages.push({ role: 'assistant', content: response.content });
      await saveState(runId, messages);
      return { outcome: 'answered', text: textOf(response.content) || 'Done.' };
    }

    // The research agent reached for drafting or sending: that is the Execution Agent's work.
    if (agent === 'research' && toolUses.some((tu) => agentForTool(tu.name) === 'execution')) {
      await saveState(runId, messages);
      return { outcome: 'handoff' };
    }

    messages.push({ role: 'assistant', content: response.content });
    let needsApproval = false;

    const handle = async (tu) => {
      // Each agent can only use its own tools.
      if (allowed && !allowed.has(tu.name)) {
        const owner = agentForTool(tu.name);
        return {
          toolUseId: tu.id,
          approvalId: null,
          content: JSON.stringify({
            error: `The ${agent} agent cannot use ${tu.name}${owner ? ` (it belongs to the ${owner} agent)` : ''}. Use only your own tools.`,
          }),
          isError: true,
        };
      }

      // A visual workflow sets hard limits: only the tools on its diagram, and never a bigger discount.
      if (limits && agentForTool(tu.name) === 'execution') {
        const blocked = !limits.allowedTools.includes(tu.name)
          ? `This workflow does not include ${tu.name}.`
          : tu.name === 'issue_discount' && Number(tu.input?.percent) > limits.maxDiscount
            ? `This workflow allows a discount of at most ${limits.maxDiscount}%.`
            : null;
        if (blocked) {
          await recordEvent(runId, agent, 'workflow.blocked', { tool: tu.name, reason: blocked });
          return { toolUseId: tu.id, approvalId: null, content: JSON.stringify({ error: blocked }), isError: true };
        }
      }

      const toolAgent = agent === 'legacy' ? agentForTool(tu.name) : agent;
      let r = await runTool(runId, tu.name, tu.input, { agent: toolAgent });
      // Retry control: a failed READ-ONLY lookup is tried again (never a send or a discount).
      const attempts = limits?.retryAttempts ?? 1;
      for (let n = 1; n < attempts && !r.ok && r.status === 'error' && agentForTool(tu.name) === 'research'; n++) {
        await sleep(150 * n);
        r = await runTool(runId, tu.name, tu.input, { agent: toolAgent });
      }
      if (r.status === 'pending_approval') {
        return { toolUseId: tu.id, approvalId: r.approvalId, content: null, isError: false };
      }
      const output = r.ok ? await guardToolOutput(runId, tu.name, r.output) : null;
      return {
        toolUseId: tu.id,
        approvalId: null,
        content: JSON.stringify(r.ok ? output : { error: r.error }),
        isError: !r.ok,
      };
    };

    let results = [];
    if (deadline && Date.now() >= deadline) return timedOut();
    if (limits?.parallel && agent === 'research' && toolUses.length > 1) {
      // Parallel control: independent lookups run at the same time.
      await recordEvent(runId, agent, 'workflow.parallel', { calls: toolUses.length });
      results = await Promise.all(toolUses.map(handle));
    } else {
      for (const tu of toolUses) {
        if (deadline && Date.now() >= deadline) return timedOut();
        results.push(await handle(tu));
      }
    }
    needsApproval = results.some((r) => r.approvalId);

    if (needsApproval) {
      // Pause here. The approval service fills in the pending results after a human decides.
      await saveState(runId, messages, results);
      await query(`UPDATE agent_runs SET status = 'awaiting_approval' WHERE id = $1`, [runId]);
      return { outcome: 'paused', approvals: results.filter((r) => r.approvalId).length };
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
  return { outcome: 'failed', text: `Stopped: the ${agent} agent exceeded ${MAX_TURNS[agent]} turns` };
}

// Adds a note for the next agent to the shared conversation (keeps user/assistant turns alternating).
function addNote(messages, text) {
  const last = messages[messages.length - 1];
  if (last?.role === 'user' && Array.isArray(last.content)) last.content.push({ type: 'text', text });
  else if (last?.role === 'user' && typeof last.content === 'string') last.content += `\n\n${text}`;
  else messages.push({ role: 'user', content: text });
}

/**
 * Runs the agents from the run's current phase until the run finishes or waits for a human.
 * Returns { status: 'completed' | 'awaiting_approval' | 'failed' }.
 */
export async function continueRun(runId) {
  const { rows } = await query(
    'SELECT status, messages, prompt, phase, plan, summary FROM agent_runs WHERE id = $1',
    [runId],
  );
  if (rows.length === 0) throw new AppError('Run not found', 404, 'RUN_NOT_FOUND');
  if (rows[0].status !== 'running') {
    throw new AppError(`Run is ${rows[0].status}, not running`, 409, 'RUN_NOT_RUNNING');
  }

  const llm = getLLM();
  const { messages, prompt } = rows[0];
  let { phase, plan, summary } = rows[0];
  phase = phase ?? 'legacy';

  try {
    if (phase === 'planning') {
      plan = await runPlanner(llm, prompt);
      await query(`UPDATE agent_runs SET plan = $2, phase = 'research' WHERE id = $1`, [runId, JSON.stringify(plan)]);
      await recordEvent(runId, 'planner', 'plan.created', { steps: plan.steps.length, requiresExecution: plan.requiresExecution });
      phase = 'research';
    }

    if (phase === 'research') {
      await recordEvent(runId, 'research', 'research.started');
      const r = await workerLoop(runId, messages, 'research', plan?.limits ?? null);
      if (r.outcome === 'failed') {
        await finishRun(runId, 'failed', r.text);
        await recordEvent(runId, 'research', 'agent.failed', { reason: r.text });
        return { status: 'failed' };
      }
      const steps = await query('SELECT count(*)::int AS n FROM agent_steps WHERE run_id = $1', [runId]);
      await recordEvent(runId, 'research', 'research.done', { toolCalls: steps.rows[0].n });

      if (r.outcome === 'handoff' || plan?.requiresExecution) {
        phase = 'analysis';
        await setPhase(runId, phase);
      } else {
        // A question only: the research report is the answer.
        summary = r.text;
        phase = 'review';
        await query(`UPDATE agent_runs SET summary = $2, phase = 'review' WHERE id = $1`, [runId, summary]);
        await recordEvent(runId, 'execution', 'execution.skipped');
      }
    }

    if (phase === 'analysis') {
      const findings = await runAnalysis(llm, prompt, plan, messages);
      addNote(
        messages,
        `[Analysis Agent findings]\n${findings}\n\n[Orchestrator] Research is finished. Execution Agent: carry out the plan.`,
      );
      await saveState(runId, messages);
      await query(`UPDATE agent_runs SET analysis = $2, phase = 'execution' WHERE id = $1`, [runId, findings]);
      await recordEvent(runId, 'analysis', 'analysis.done');
      await recordEvent(runId, 'execution', 'execution.started');
      phase = 'execution';
    }

    if (phase === 'execution' || phase === 'legacy') {
      if (rows[0].phase === 'execution') await recordEvent(runId, 'execution', 'execution.resumed');
      const r = await workerLoop(runId, messages, phase, plan?.limits ?? null);
      if (r.outcome === 'paused') {
        await recordEvent(runId, 'execution', 'execution.paused', { approvals: r.approvals });
        logger.info({ runId }, 'Run paused: waiting for human approval');
        return { status: 'awaiting_approval' };
      }
      if (r.outcome === 'failed') {
        await finishRun(runId, 'failed', r.text);
        await recordEvent(runId, 'execution', 'agent.failed', { reason: r.text });
        return { status: 'failed' };
      }
      summary = r.text;
      if (phase === 'legacy') {
        await finishRun(runId, 'completed', summary);
        return { status: 'completed' };
      }
      await query(`UPDATE agent_runs SET summary = $2, phase = 'review' WHERE id = $1`, [runId, summary]);
      await recordEvent(runId, 'execution', 'execution.done');
      phase = 'review';
    }

    if (phase === 'review') {
      const review = await runReviewer(runId, summary);
      await query(`UPDATE agent_runs SET review = $2 WHERE id = $1`, [runId, JSON.stringify(review)]);
      await recordEvent(runId, 'reviewer', 'review.done', { verdict: review.verdict });
      await finishRun(runId, 'completed', summary || 'Done.', 'done');
      return { status: 'completed' };
    }

    // A finished phase that is still marked running (should not happen): close it.
    await finishRun(runId, 'completed', summary || 'Done.');
    return { status: 'completed' };
  } catch (err) {
    logger.error({ err, runId }, 'Agent run failed');
    await finishRun(runId, 'failed', err.message);
    await recordEvent(runId, phase === 'planning' ? 'planner' : phase, 'agent.failed', { reason: err.message });
    return { status: 'failed' };
  }
}