// The agents that think but never touch data: Planner, Analysis and Reviewer.
import { query } from '../db/pool.js';
import { PLANNER_PROMPT, ANALYSIS_PROMPT } from './prompt.js';

const textOf = (response) =>
  response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();

const VALID_AGENTS = new Set(['research', 'analysis', 'execution', 'reviewer']);

function parsePlan(raw, prompt) {
  const fallback = {
    goal: prompt.slice(0, 200),
    requiresExecution: true,
    steps: [
      { agent: 'research', task: 'Collect the data needed for the request' },
      { agent: 'analysis', task: 'Study the data and decide what needs action' },
      { agent: 'execution', task: 'Carry out the actions, with human approval' },
      { agent: 'reviewer', task: 'Check the result' },
    ],
    fallback: true,
  };
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return fallback;
  try {
    const p = JSON.parse(match[0]);
    const steps = (Array.isArray(p.steps) ? p.steps : [])
      .filter((s) => VALID_AGENTS.has(s?.agent) && typeof s.task === 'string')
      .slice(0, 8)
      .map((s) => ({ agent: s.agent, task: s.task.slice(0, 300) }));
    if (steps.length === 0) return fallback;
    return {
      goal: typeof p.goal === 'string' ? p.goal.slice(0, 300) : fallback.goal,
      requiresExecution: Boolean(p.requiresExecution),
      steps,
    };
  } catch {
    return fallback;
  }
}

/** Planner Agent: turns the operator's request into a plan. */
export async function runPlanner(llm, prompt) {
  const response = await llm.createMessage({
    system: PLANNER_PROMPT,
    messages: [{ role: 'user', content: prompt }],
    tools: [],
  });
  return parsePlan(textOf(response), prompt);
}

// Tool calls and results from the shared conversation, for the Analysis Agent.
export function collectResearch(messages) {
  const calls = [];
  const byId = new Map();
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === 'tool_use') {
        const c = { tool: b.name, input: b.input, result: null };
        calls.push(c);
        byId.set(b.id, c);
      } else if (b.type === 'tool_result' && byId.has(b.tool_use_id)) {
        byId.get(b.tool_use_id).result = b.content;
      }
    }
  }
  return calls;
}

/** Analysis Agent: reads the research data and writes findings. */
export async function runAnalysis(llm, prompt, plan, messages) {
  const research = collectResearch(messages);
  let data = JSON.stringify(research);
  if (data.length > 14000) data = `${data.slice(0, 14000)}... (truncated)`;
  const response = await llm.createMessage({
    system: ANALYSIS_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Operator request:\n${prompt}\n\nPlan goal: ${plan?.goal ?? ''}\n\nResearch data (JSON):\n${data}`,
      },
    ],
    tools: [],
  });
  return textOf(response) || 'No findings.';
}

const CLAIM_PATTERNS = [
  /(?:sensitive actions completed|reminders sent|emails sent)\s*:\s*(\d+)/i,
  /(?:الإجراءات الحساسة المنفذة|التذكيرات المرسلة)\s*:\s*(\d+)/,
];

/**
 * Reviewer Agent: checks the final result against what really happened (recorded steps, approvals, security log).
 * It uses the database as the source of truth, not the AI's words.
 * Returns { verdict: 'passed' | 'needs_attention', facts, checks: [{ key, ok, params }] }.
 */
export async function runReviewer(runId, summary) {
  const [steps, approvals, security] = await Promise.all([
    query(
      `SELECT tool_name AS tool, status, count(*)::int AS n FROM agent_steps WHERE run_id = $1 GROUP BY 1, 2`,
      [runId],
    ),
    query(`SELECT status, count(*)::int AS n FROM approvals WHERE run_id = $1 GROUP BY 1`, [runId]),
    query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'security.injection_suspected' AND entity_id = $1`,
      [String(runId)],
    ),
  ]);

  const count = (pred) => steps.rows.filter(pred).reduce((n, r) => n + r.n, 0);
  const sensitive = (r) => r.tool === 'send_email' || r.tool === 'issue_discount' || r.tool === 'send_to_system';
  const facts = {
    toolCalls: count(() => true),
    emailsSent: count((r) => r.tool === 'send_email' && r.status === 'success'),
    discountsIssued: count((r) => r.tool === 'issue_discount' && r.status === 'success'),
    actionsCompleted: count((r) => sensitive(r) && r.status === 'success'),
    actionsRejected: count((r) => r.status === 'rejected'),
    failedSteps: count((r) => r.status === 'error'),
    pendingApprovals: approvals.rows.find((r) => r.status === 'pending')?.n ?? 0,
    securityFlags: security.rows[0]?.n ?? 0,
  };

  const checks = [
    { key: 'has_summary', ok: Boolean(summary && summary.trim()) },
    { key: 'approvals_decided', ok: facts.pendingApprovals === 0, params: { n: facts.pendingApprovals } },
    { key: 'no_failed_steps', ok: facts.failedSteps === 0, params: { n: facts.failedSteps } },
    { key: 'no_security_flags', ok: facts.securityFlags === 0, params: { n: facts.securityFlags } },
  ];

  // If the summary states a number of completed actions, it must match the records.
  for (const re of CLAIM_PATTERNS) {
    const m = summary?.match(re);
    if (m) {
      const claimed = Number(m[1]);
      checks.push({
        key: 'claims_match',
        ok: claimed === facts.actionsCompleted,
        params: { claimed, actual: facts.actionsCompleted },
      });
      break;
    }
  }

  return {
    agent: 'reviewer',
    verdict: checks.every((c) => c.ok) ? 'passed' : 'needs_attention',
    facts,
    checks,
    reviewedAt: new Date().toISOString(),
  };
}