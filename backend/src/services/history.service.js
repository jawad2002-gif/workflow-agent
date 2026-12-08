import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { offsetOf, buildPage } from '../utils/pagination.js';

// Which data each tool reads or writes (shown in the history as "data sources").
const SOURCES = {
  get_delayed_orders: ['orders'],
  get_unpaid_orders: ['orders', 'payments'],
  check_payment_status: ['payments'],
  find_customers: ['customers'],
  get_customer_profile: ['customers'],
  get_customer_orders: ['orders'],
  search_knowledge: ['knowledge base'],
  recall_memory: ['memory'],
  check_inventory: ['inventory'],
  query_records: ['company records'],
  generate_report: ['reports'],
  call_integration: ['external services'],
  create_task: ['tasks'],
  draft_apology_email: ['customers', 'orders', 'email_outbox'],
  draft_payment_reminder: ['customers', 'orders', 'email_outbox'],
  send_email: ['email_outbox'],
  issue_discount: ['discount_codes'],
};

const trim = (value, max = 1500) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  return text.length > max ? `${text.slice(0, max)}…` : text;
};
const isPerson = (who) => Boolean(who) && !String(who).startsWith('policy:') && who !== 'system';

/** A list of runs for the History page, with filters. */
export async function listHistory({ page, limit, q, status, workflowId }) {
  const where = [];
  const params = [];
  // "?" in the SQL piece becomes the new parameter (the same one can be used twice).
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (q) add('(r.prompt ILIKE ? OR r.started_by ILIKE ?)', `%${q}%`);
  if (status) add('r.status = ?', status);
  if (workflowId) add('r.workflow_id = ?', workflowId);
  const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [count, data] = await Promise.all([
    query(`SELECT count(*)::int AS total FROM agent_runs r ${sqlWhere}`, params),
    query(
      `SELECT r.id, r.prompt, r.status, r.started_by AS "startedBy", r.provider,
              r.created_at AS "createdAt", r.finished_at AS "finishedAt",
              r.workflow_id AS "workflowId", r.workflow_version AS "workflowVersion", w.name AS "workflowName",
              (SELECT count(*)::int FROM agent_steps s WHERE s.run_id = r.id) AS "stepCount",
              (SELECT count(*)::int FROM agent_steps s WHERE s.run_id = r.id AND s.status = 'error') AS "errorCount",
              (SELECT count(*)::int FROM approvals a WHERE a.run_id = r.id) AS "approvalCount",
              (SELECT count(*)::int FROM approvals a WHERE a.run_id = r.id AND a.status = 'pending') AS "pendingApprovals"
         FROM agent_runs r LEFT JOIN workflows w ON w.id = r.workflow_id
         ${sqlWhere}
        ORDER BY r.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offsetOf({ page, limit })],
    ),
  ]);
  return buildPage(data.rows, count.rows[0].total, { page, limit });
}

/**
 * Everything that happened in one run, in time order: who started it, what was asked, which agents
 * and tools ran, what the risk engine decided, who edited / approved / rejected, and what was executed.
 */
export async function getRunHistory(runId) {
  const runQ = await query(
    `SELECT r.id, r.prompt, r.status, r.summary, r.provider, r.started_by AS "startedBy", r.plan, r.review,
            r.created_at AS "createdAt", r.finished_at AS "finishedAt",
            r.workflow_id AS "workflowId", r.workflow_version AS "workflowVersion", w.name AS "workflowName"
       FROM agent_runs r LEFT JOIN workflows w ON w.id = r.workflow_id WHERE r.id = $1`,
    [runId],
  );
  if (!runQ.rows[0]) throw new AppError('Run not found', 404, 'RUN_NOT_FOUND');
  const run = runQ.rows[0];

  const [stepsQ, eventsQ, approvalsQ] = await Promise.all([
    query(
      `SELECT id, step_index AS "stepIndex", tool_name AS "tool", agent, status, input, output, error,
              duration_ms AS "durationMs", created_at AS "at"
         FROM agent_steps WHERE run_id = $1 ORDER BY step_index`,
      [runId],
    ),
    query(`SELECT id, agent, event, details, created_at AS "at" FROM agent_events WHERE run_id = $1 ORDER BY id`, [runId]),
    query(
      `SELECT id, step_id AS "stepId", action_type AS "actionType", payload, status, risk, policy, auto_approved AS "autoApproved",
              decided_by AS "decidedBy", decided_at AS "decidedAt", created_at AS "at",
              edited_by AS "editedBy", edited_at AS "editedAt", original, assigned_to AS "assignedTo"
         FROM approvals WHERE run_id = $1 ORDER BY created_at`,
      [runId],
    ),
  ]);
  const steps = stepsQ.rows;
  const approvals = approvalsQ.rows;
  const ids = approvals.map((a) => a.id);

  const [notesQ, votesQ, auditQ] = await Promise.all([
    ids.length
      ? query(`SELECT id, approval_id AS "approvalId", kind, author, body, details, created_at AS "at" FROM approval_notes WHERE approval_id = ANY($1::uuid[]) ORDER BY id`, [ids])
      : { rows: [] },
    ids.length
      ? query(`SELECT id, approval_id AS "approvalId", user_email AS "email", user_name AS "name", role, created_at AS "at" FROM approval_votes WHERE approval_id = ANY($1::uuid[]) ORDER BY id`, [ids])
      : { rows: [] },
    query(
      `SELECT id, user_email AS "email", action, entity_type AS "entityType", entity_id AS "entityId", details, created_at AS "at"
         FROM audit_log
        WHERE (entity_type = 'run' AND entity_id = $1)
           OR (entity_type = 'approval' AND entity_id = ANY($2::text[]) AND action IN ('approval.rejected', 'approval.approved'))
        ORDER BY id`,
      [runId, ids],
    ),
  ]);

  const reasonOf = new Map(); // approval id -> rejection reason from the audit log
  for (const a of auditQ.rows) if (a.action === 'approval.rejected' && a.details?.reason) reasonOf.set(a.entityId, a.details.reason);
  const label = new Map(approvals.map((a) => [a.id, a.actionType]));

  const tl = [];
  const push = (e) => tl.push({ ...e, at: new Date(e.at).toISOString() });

  push({ id: 'run', at: run.createdAt, kind: 'run', key: 'run.started', actorType: run.startedBy ? 'user' : 'system', actor: run.startedBy, data: { workflow: run.workflowName, version: run.workflowVersion }, details: { input: run.prompt } });

  for (const e of eventsQ.rows) {
    push({ id: `e${e.id}`, at: e.at, kind: 'agent', key: `event.${e.event}`, actorType: 'agent', actor: e.agent, data: e.details, isError: e.event === 'agent.failed' });
  }

  let prev = null;
  for (const s of steps) {
    const retry = Boolean(prev && prev.tool === s.tool && prev.status === 'error');
    prev = s;
    push({
      id: `s${s.id}`, at: s.at, kind: 'tool', key: 'tool.call', actorType: 'agent', actor: s.agent,
      data: { tool: s.tool, status: s.status, durationMs: s.durationMs, retry, error: s.error },
      details: { input: s.input, output: s.output == null ? null : trim(s.output), sources: SOURCES[s.tool] ?? [] },
      isError: s.status === 'error',
    });
  }

  for (const a of approvals) {
    const need = a.policy ?? {};
    push({
      id: `a${a.id}`, at: a.at, kind: 'approval', key: 'approval.requested', actorType: 'system', actor: 'risk', approvalId: a.id,
      data: { action: a.actionType, level: a.risk?.level, score: a.risk?.score, needed: need.approvalsNeeded, minRole: need.minRole, auto: a.autoApproved },
      details: { payload: a.payload, riskReasons: a.risk?.reasons ?? [] },
    });
    if (a.editedAt) {
      // original vs final: what the human changed
      push({ id: `m${a.id}`, at: a.editedAt, kind: 'human', key: 'approval.edited', actorType: 'user', actor: a.editedBy, approvalId: a.id, data: { action: a.actionType }, details: { original: a.original } });
    }
    if (a.decidedAt && a.status !== 'pending') {
      const auto = a.autoApproved;
      push({
        id: `d${a.id}`, at: a.decidedAt, kind: 'human',
        key: auto ? 'approval.auto' : a.status === 'approved' ? 'approval.approved' : 'approval.rejected',
        actorType: auto || !isPerson(a.decidedBy) ? 'system' : 'user', actor: a.decidedBy, approvalId: a.id,
        data: { action: a.actionType, modified: Boolean(a.editedAt), reason: reasonOf.get(a.id) ?? null },
      });
    }
  }
  for (const n of notesQ.rows) {
    push({ id: `n${n.id}`, at: n.at, kind: 'human', key: `note.${n.kind}`, actorType: n.kind === 'answer' ? 'agent' : 'user', actor: n.kind === 'answer' ? 'analysis' : n.author, approvalId: n.approvalId, data: { action: label.get(n.approvalId) }, details: { body: n.body, ...n.details } });
  }
  for (const v of votesQ.rows) {
    push({ id: `v${v.id}`, at: v.at, kind: 'human', key: 'approval.vote', actorType: 'user', actor: v.email, approvalId: v.approvalId, data: { role: v.role, action: label.get(v.approvalId) } });
  }
  for (const a of auditQ.rows) {
    if (a.action === 'security.injection_suspected') {
      push({ id: `x${a.id}`, at: a.at, kind: 'security', key: 'security.injection', actorType: 'system', actor: 'system', data: { tool: a.details?.tool }, isError: true });
    }
  }
  tl.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));

  // ----- summary -----
  const toolCounts = {};
  const sources = new Set();
  let retries = 0;
  for (const e of tl) {
    if (e.key !== 'tool.call') continue;
    toolCounts[e.data.tool] = (toolCounts[e.data.tool] ?? 0) + 1;
    for (const s of e.details.sources) sources.add(s);
    if (e.data.retry) retries += 1;
  }
  const agents = [...new Set([...eventsQ.rows.map((e) => e.agent), ...steps.map((s) => s.agent)].filter(Boolean))];
  const ok = (tool) => steps.filter((s) => s.tool === tool && s.status === 'success').length;
  const people = [...new Set(tl.filter((e) => e.actorType === 'user' && e.actor).map((e) => e.actor))];
  const end = run.finishedAt ? new Date(run.finishedAt) : new Date();

  return {
    run: { id: run.id, input: run.prompt, status: run.status, summary: run.summary, startedBy: run.startedBy, startedAt: run.createdAt, finishedAt: run.finishedAt, workflow: run.workflowId ? { id: run.workflowId, name: run.workflowName, version: run.workflowVersion } : null, provider: run.provider },
    summary: {
      agents,
      tools: toolCounts,
      dataSources: [...sources],
      people,
      approvals: {
        total: approvals.length,
        approved: approvals.filter((a) => a.status === 'approved' && !a.autoApproved).length,
        auto: approvals.filter((a) => a.autoApproved).length,
        rejected: approvals.filter((a) => a.status === 'rejected').length,
        pending: approvals.filter((a) => a.status === 'pending').length,
        modified: approvals.filter((a) => a.editedAt).length,
      },
      executed: { draftsCreated: ok('draft_apology_email') + ok('draft_payment_reminder'), emailsSent: ok('send_email'), discountsIssued: ok('issue_discount') },
      errors: steps.filter((s) => s.status === 'error').length + eventsQ.rows.filter((e) => e.event === 'agent.failed').length,
      retries,
      durationMs: end - new Date(run.createdAt),
    },
    timeline: tl,
  };
}