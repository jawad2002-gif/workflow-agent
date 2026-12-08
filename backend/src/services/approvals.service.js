import { query, withTransaction } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { getTool } from '../tools/registry.js';
import { offsetOf, buildPage } from '../utils/pagination.js';
import { recordAudit } from './audit.service.js';
import { loadLimits, approvalExpiry, isExpired } from '../guardrails/policy.js';
import { assessRisk } from '../agent/risk.js';
import { notifyAssignedInBackground, notifyMentionsInBackground } from './notifications.service.js';
import { resolveMentions, noteUuid } from './mentions.js';
import { buildInsight } from '../agent/insight.js';
import { FOLLOWUP_PROMPT } from '../agent/prompt.js';
import { getLLM } from '../llm/index.js';
import { recordEvent } from '../agent/agents.js';
import { getRule, snapshot, progressOf, checkCanAct, DECIDER_ROLES } from '../agent/routing.js';

const limits = loadLimits();

const elapsedMs = (start) => Math.round(performance.now() - start);

/**
 * Adds a human-readable "preview" to each approval so the reviewer sees exactly what
 * will happen (the full email, or who receives which discount) before deciding.
 */
async function attachPreviews(rows) {
  const emailIds = rows
    .filter((r) => r.actionType === 'send_email')
    .map((r) => r.payload?.input?.emailId)
    .filter(Boolean);
  const customerIds = rows
    .filter((r) => r.actionType === 'issue_discount')
    .map((r) => r.payload?.input?.customerId)
    .filter(Boolean);

  const [emails, customers] = await Promise.all([
    emailIds.length
      ? query(
          `SELECT e.id, e.to_email, e.subject, e.body, e.order_id, e.customer_id, c.name, c.tier
             FROM email_outbox e JOIN customers c ON c.id = e.customer_id
            WHERE e.id = ANY($1::uuid[])`,
          [emailIds],
        )
      : { rows: [] },
    customerIds.length
      ? query(`SELECT id, name, email, tier FROM customers WHERE id = ANY($1::uuid[])`, [customerIds])
      : { rows: [] },
  ]);

  const emailById = new Map(emails.rows.map((e) => [e.id, e]));
  const customerById = new Map(customers.rows.map((c) => [c.id, c]));

  return rows.map((r) => {
    let preview = null;
    if (r.actionType === 'send_email') {
      const e = emailById.get(r.payload?.input?.emailId);
      if (e) {
        preview = {
          kind: 'email',
          emailKind: e.subject.startsWith('Payment reminder') ? 'reminder' : 'apology',
          to: e.to_email,
          toName: e.name,
          customerId: e.customer_id,
          tier: e.tier,
          subject: e.subject,
          body: e.body,
          orderRef: e.order_id ? String(e.order_id).slice(0, 8) : null,
        };
      }
    } else if (r.actionType === 'issue_discount') {
      const c = customerById.get(r.payload?.input?.customerId);
      if (c) {
        preview = {
          kind: 'discount',
          customerName: c.name,
          customerId: c.id,
          email: c.email,
          tier: c.tier,
          percent: r.payload.input.percent,
          reason: r.payload.input.reason,
        };
      }
    }
    if (r.actionType === 'send_to_system') {
      const i = r.payload?.input ?? {};
      preview = { kind: 'webhook', system: i.system, path: i.path ?? '/', event: i.event, data: i.data ?? {}, reason: i.reason ?? '' };
    }
    const expiresAt = approvalExpiry(r.createdAt, limits.approvalTtlHours);
    return {
      ...r,
      preview,
      expiresAt: expiresAt.toISOString(),
      expired: r.status === 'pending' && Date.now() > expiresAt.getTime(),
    };
  });
}

const DETAIL_COLUMNS = `
  CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'role', u.role) END AS "assignedTo",
  a.assigned_by AS "assignedBy", a.assigned_at AS "assignedAt",
  a.edited_by AS "editedBy", a.edited_at AS "editedAt", a.original,
  (SELECT count(*)::int FROM approval_notes n WHERE n.approval_id = a.id) AS "noteCount",
  a.policy, a.auto_approved AS "autoApproved",
  COALESCE((SELECT json_agg(json_build_object('user_email', v.user_email, 'user_name', v.user_name, 'role', v.role, 'created_at', v.created_at) ORDER BY v.id)
              FROM approval_votes v WHERE v.approval_id = a.id), '[]'::json) AS votes`;

// Approvals created before risk routing have no rule: they keep the old behaviour (one reviewer).
const LEGACY_RULE = { level: null, autoApprove: false, approvalsNeeded: 1, minRole: 'reviewer', needsManager: false };
const ruleOf = (a) => a.policy ?? LEGACY_RULE;
const withProgress = (a) => ({ ...a, progress: progressOf(ruleOf(a), a.votes ?? []) });

export async function listApprovals({ page, limit, status, runId, assignedTo }) {
  const where = [];
  const params = [];
  if (status) {
    params.push(status);
    where.push(`a.status = $${params.length}`);
  }
  if (runId) {
    params.push(runId);
    where.push(`a.run_id = $${params.length}`);
  }
  if (assignedTo) {
    params.push(assignedTo);
    where.push(`a.assigned_to = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [count, data] = await Promise.all([
    query(`SELECT count(*)::int AS total FROM approvals a ${whereSql}`, params),
    query(
      `SELECT a.id, a.run_id AS "runId", a.action_type AS "actionType", a.payload, a.status, a.reason, a.risk,
              a.decided_by AS "decidedBy", a.decided_at AS "decidedAt", a.created_at AS "createdAt",
              r.prompt AS "runPrompt", ${DETAIL_COLUMNS}
         FROM approvals a JOIN agent_runs r ON r.id = a.run_id
         LEFT JOIN users u ON u.id = a.assigned_to
         ${whereSql}
        ORDER BY a.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offsetOf({ page, limit })],
    ),
  ]);
  const rows = (await attachPreviews(data.rows)).map(withProgress);
  return buildPage(rows, count.rows[0].total, { page, limit });
}

/**
 * Approves or rejects one pending approval.
 * - approved: runs the real tool action and updates the trace step
 * - rejected: nothing runs, the step is marked "rejected" (the reason is stored)
 * The decision is written to the audit log in the same transaction.
 * When no approvals remain for the run, the paused conversation is completed
 * and the run is set back to "running". The caller then calls continueRun(resumeRunId).
 */
export async function decideApproval(approvalId, decision, decidedBy, actor = null, reason = null) {
  return withTransaction(async (client) => {
    const found = await client.query(
      `SELECT id, run_id, step_id, action_type, payload, status, created_at, assigned_to, risk, policy
         FROM approvals WHERE id = $1 FOR UPDATE`,
      [approvalId],
    );
    if (found.rows.length === 0) throw new AppError('Approval not found', 404, 'APPROVAL_NOT_FOUND');

    const approval = found.rows[0];
    if (approval.status !== 'pending') {
      throw new AppError(`This approval was already ${approval.status}`, 409, 'ALREADY_DECIDED');
    }
    // Once assigned, only that person (or an admin) decides.
    if (approval.assigned_to && actor && actor.role !== 'admin' && actor.id !== approval.assigned_to) {
      throw new AppError('This approval is assigned to another person', 403, 'ASSIGNED_TO_OTHER');
    }
    // Old requests may describe a situation that has changed. They can be rejected, never approved.
    if (decision === 'approved' && isExpired(approval.created_at, limits.approvalTtlHours)) {
      throw new AppError(
        `This approval expired after ${limits.approvalTtlHours} hours. Reject it and run the agent again.`,
        410,
        'APPROVAL_EXPIRED',
      );
    }

    // Risk routing: who may decide, and how many people must approve.
    const rule = ruleOf(approval);
    const votes = (
      await client.query(`SELECT user_email, user_name, role, created_at FROM approval_votes WHERE approval_id = $1 ORDER BY id`, [approvalId])
    ).rows;
    if (actor) checkCanAct(actor, rule, votes, decision === 'approved');

    if (decision === 'approved' && actor) {
      await client.query(
        `INSERT INTO approval_votes (approval_id, user_id, user_email, user_name, role) VALUES ($1, $2, $3, $4, $5)`,
        [approvalId, actor.id ?? null, actor.email, actor.name ?? null, actor.role],
      );
      votes.push({ user_email: actor.email, user_name: actor.name, role: actor.role, created_at: new Date() });
      const progress = progressOf(rule, votes);
      if (!progress.complete) {
        // More approvals are needed: nothing runs yet.
        await recordAudit(client, {
          user: actor,
          action: 'approval.vote',
          entityType: 'approval',
          entityId: approvalId,
          details: { runId: approval.run_id, actionType: approval.action_type, approved: progress.approved, needed: progress.needed, level: rule.level },
        });
        const remaining = await client.query(
          `SELECT count(*)::int AS n FROM approvals WHERE run_id = $1 AND status = 'pending'`,
          [approval.run_id],
        );
        return { approvalId, runId: approval.run_id, decision: 'vote_recorded', progress, remaining: remaining.rows[0].n, resumeRunId: null };
      }
    }

    if (decision === 'approved') {
      const tool = getTool(approval.action_type);
      const started = performance.now();
      let output = null;
      let error = null;
      try {
        if (!tool) throw new Error(`Unknown tool: ${approval.action_type}`);
        output = await tool.execute(approval.payload.input, { runId: approval.run_id, approvalId });
      } catch (err) {
        error = err.message;
        logger.warn({ tool: approval.action_type, err: err.message }, 'Approved action failed');
      }
      await client.query(
        `UPDATE agent_steps
            SET status = $2, output = $3, error = $4,
                duration_ms = COALESCE(duration_ms, 0) + $5
          WHERE id = $1`,
        [
          approval.step_id,
          error ? 'error' : 'success',
          output === null ? null : JSON.stringify(output),
          error,
          elapsedMs(started),
        ],
      );
    } else {
      await client.query(`UPDATE agent_steps SET status = 'rejected' WHERE id = $1`, [approval.step_id]);
    }

    await client.query(
      `UPDATE approvals SET status = $2, decided_by = $3, decided_at = now(), reason = $4 WHERE id = $1`,
      [approvalId, decision, decidedBy, decision === 'rejected' ? reason : null],
    );

    await recordAudit(client, {
      user: actor,
      action: `approval.${decision}`,
      entityType: 'approval',
      entityId: approvalId,
      details: {
        runId: approval.run_id,
        actionType: approval.action_type,
        ...(decision === 'rejected' && reason ? { reason } : {}),
      },
    });

    const run = await client.query(
      'SELECT status, messages, pending_turn FROM agent_runs WHERE id = $1 FOR UPDATE',
      [approval.run_id],
    );
    const remaining = await client.query(
      `SELECT count(*)::int AS n FROM approvals WHERE run_id = $1 AND status = 'pending'`,
      [approval.run_id],
    );

    const base = { approvalId, runId: approval.run_id, decision, remaining: remaining.rows[0].n };
    const pending = run.rows[0].pending_turn;

    if (base.remaining > 0) return { ...base, resumeRunId: null };

    // The agent is still creating this turn's approvals; it will pause the run itself.
    if (run.rows[0].status === 'running' && !pending) return { ...base, resumeRunId: null };

    if (!pending) {
      // Nothing to resume (e.g. a run created outside the agent loop): close it.
      await client.query(
        `UPDATE agent_runs
            SET status = 'completed',
                summary = COALESCE(summary, 'Closed: all approvals decided.'),
                finished_at = now()
          WHERE id = $1`,
        [approval.run_id],
      );
      return { ...base, resumeRunId: null };
    }

    // Every approval of this run is decided: complete the paused turn.
    const results = [];
    for (const p of pending) {
      if (!p.approvalId) {
        results.push({
          type: 'tool_result',
          tool_use_id: p.toolUseId,
          content: p.content,
          ...(p.isError ? { is_error: true } : {}),
        });
        continue;
      }
      const s = await client.query(
        `SELECT s.status, s.output, s.error
           FROM approvals a JOIN agent_steps s ON s.id = a.step_id
          WHERE a.id = $1`,
        [p.approvalId],
      );
      const step = s.rows[0];
      if (step.status === 'success') {
        results.push({ type: 'tool_result', tool_use_id: p.toolUseId, content: JSON.stringify(step.output) });
      } else if (step.status === 'rejected') {
        results.push({
          type: 'tool_result',
          tool_use_id: p.toolUseId,
          content: JSON.stringify({
            error: 'Rejected by a human reviewer. This action was NOT performed. Do not retry it.',
          }),
          is_error: true,
        });
      } else {
        results.push({
          type: 'tool_result',
          tool_use_id: p.toolUseId,
          content: JSON.stringify({ error: step.error }),
          is_error: true,
        });
      }
    }

    const messages = run.rows[0].messages;
    messages.push({ role: 'user', content: results });
    await client.query(
      `UPDATE agent_runs SET messages = $2, pending_turn = NULL, status = 'running' WHERE id = $1`,
      [approval.run_id, JSON.stringify(messages)],
    );

    return { ...base, resumeRunId: approval.run_id };
  });
}

// ---------------------------------------------------------------------------
// Step 2: details, edit before approving, ask the agents, assign, comments.
// ---------------------------------------------------------------------------

async function loadApproval(id, client = null) {
  const q = client ? client.query.bind(client) : query;
  const { rows } = await q(
    `SELECT a.id, a.run_id AS "runId", a.step_id AS "stepId", a.action_type AS "actionType", a.payload, a.status,
            a.reason, a.risk, a.decided_by AS "decidedBy", a.decided_at AS "decidedAt", a.created_at AS "createdAt",
            r.prompt AS "runPrompt", ${DETAIL_COLUMNS}
       FROM approvals a JOIN agent_runs r ON r.id = a.run_id
       LEFT JOIN users u ON u.id = a.assigned_to
      WHERE a.id = $1 ${client ? 'FOR UPDATE OF a' : ''}`,
    [id],
  );
  if (rows.length === 0) throw new AppError('Approval not found', 404, 'APPROVAL_NOT_FOUND');
  return rows[0];
}

async function listNotes(approvalId) {
  const { rows } = await query(
    `SELECT id, kind, author, body, details, created_at AS "createdAt"
       FROM approval_notes WHERE approval_id = $1 ORDER BY id`,
    [approvalId],
  );
  return rows;
}

async function addNote(runner, approvalId, kind, author, body = '', details = {}) {
  const q = runner ? runner.query.bind(runner) : query;
  const { rows } = await q(
    `INSERT INTO approval_notes (approval_id, kind, author, body, details)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, kind, author, body, details, created_at AS "createdAt"`,
    [approvalId, kind, author, body, JSON.stringify(details)],
  );
  return rows[0];
}

const mustBePending = (a) => {
  if (a.status !== 'pending') throw new AppError(`This approval was already ${a.status}`, 409, 'ALREADY_DECIDED');
};
const mustBeAllowed = (a, actor) => {
  if (a.assignedTo && actor.role !== 'admin' && actor.id !== a.assignedTo.id) {
    throw new AppError('This approval is assigned to another person', 403, 'ASSIGNED_TO_OTHER');
  }
};

/** Everything the reviewer needs on one screen. */
export async function getApprovalDetail(id) {
  const approval = await loadApproval(id);
  const [withPreview] = await attachPreviews([approval]);
  const [insight, notes] = await Promise.all([buildInsight(approval), listNotes(id)]);
  if (insight) delete insight.facts;
  return { ...withProgress(withPreview), insight, notes };
}

/**
 * Edit the action before approving it. Email: subject and body of the draft. Discount: percent and reason.
 * The first version is kept in `original`, the Risk Agent scores the new version, and the change is audited.
 */
export async function editApproval(id, changes, actor) {
  await withTransaction(async (client) => {
    const a = await loadApproval(id, client);
    mustBePending(a);
    mustBeAllowed(a, actor);
    checkCanAct(actor, ruleOf(a), [], false); // a high-risk action can only be changed by someone who may approve it
    const input = a.payload.input;
    let before;
    let after;

    if (a.actionType === 'send_email') {
      const { rows } = await client.query(
        `SELECT subject, body, status FROM email_outbox WHERE id = $1 FOR UPDATE`,
        [input.emailId],
      );
      if (!rows[0] || rows[0].status !== 'draft') throw new AppError('This email is not a draft any more', 409, 'EMAIL_ALREADY_SENT');
      before = { subject: rows[0].subject, body: rows[0].body };
      after = { subject: changes.subject ?? before.subject, body: changes.body ?? before.body };
      if (after.subject.trim().length < 3 || after.body.trim().length < 10) {
        throw new AppError('Subject needs 3+ characters and the email body 10+', 400, 'VALIDATION_ERROR');
      }
      await client.query(`UPDATE email_outbox SET subject = $2, body = $3 WHERE id = $1`, [input.emailId, after.subject, after.body]);
    } else if (a.actionType === 'issue_discount') {
      before = { percent: input.percent, reason: input.reason };
      after = { percent: changes.percent ?? before.percent, reason: changes.reason ?? before.reason };
      const parsed = getTool('issue_discount').inputSchema.safeParse({ ...input, ...after });
      if (!parsed.success) throw new AppError('Discount must be 1-20% with a reason of 3-200 characters', 400, 'VALIDATION_ERROR');
      Object.assign(input, parsed.data);
      await client.query(`UPDATE agent_steps SET input = $2 WHERE id = $1`, [a.stepId, JSON.stringify(input)]);
    } else {
      throw new AppError('This action cannot be edited', 400, 'NOT_EDITABLE');
    }

    const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
    if (changed.length === 0) throw new AppError('Nothing changed', 400, 'NO_CHANGES');

    const tool = getTool(a.actionType);
    const description = await tool.describe(input);
    const risk = await assessRisk(a.actionType, input, client);
    // The new risk level picks the rule. A person is already reviewing it, so it never becomes automatic.
    const rule = { ...snapshot(await getRule(risk.level, client)), autoApprove: false };
    // Approvals given to the old version do not count for the new one.
    const cleared = await client.query(`DELETE FROM approval_votes WHERE approval_id = $1`, [id]);
    await client.query(
      `UPDATE approvals
          SET payload = $2, risk = $3, edited_by = $4, edited_at = now(),
              original = COALESCE(original, $5), policy = $6
        WHERE id = $1`,
      [id, JSON.stringify({ ...a.payload, input, description }), JSON.stringify(risk), actor.email, JSON.stringify(before), JSON.stringify(rule)],
    );
    await addNote(client, id, 'edit', actor.email, '', {
      fields: changed,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      risk: { from: a.risk?.level ?? null, to: risk.level, score: risk.score },
      votesCleared: cleared.rowCount,
    });
    await recordAudit(client, {
      user: actor,
      action: 'approval.edited',
      entityType: 'approval',
      entityId: id,
      details: { runId: a.runId, actionType: a.actionType, fields: changed, riskLevel: risk.level },
    });
    await recordEvent(a.runId, 'risk', 'risk.assessed', { approvalId: id, tool: a.actionType, level: risk.level, score: risk.score, edited: true }, client);
  });
  return getApprovalDetail(id);
}

/** Ask the Analysis Agent a question about this action. The question and the answer are kept in the thread. */
export async function askAgents(id, question, actor) {
  const a = await loadApproval(id);
  const [withPreview] = await attachPreviews([a]);
  const insight = await buildInsight(a);
  const context = {
    action: a.actionType,
    description: a.payload?.description,
    preview: withPreview.preview,
    risk: a.risk,
    confidence: insight?.confidence,
    reasoning: insight?.reasoning,
    evidence: insight?.evidence,
    facts: insight?.facts,
    earlierFindings: insight?.findings,
  };
  const q = await addNote(null, id, 'question', actor.email, question);
  let answer;
  try {
    const llm = getLLM();
    const res = await llm.createMessage({
      system: FOLLOWUP_PROMPT,
      messages: [{ role: 'user', content: `QUESTION: ${question}\n\nCONTEXT (JSON): ${JSON.stringify(context)}` }],
      tools: [],
    });
    answer = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim() || '—';
  } catch (err) {
    logger.error({ err, approvalId: id }, 'Follow-up analysis failed');
    throw new AppError('The Analysis Agent could not answer right now. Try again.', 502, 'ANALYSIS_FAILED');
  }
  const ans = await addNote(null, id, 'answer', 'analysis', answer, { questionId: q.id });
  await recordAudit(null, {
    user: actor,
    action: 'approval.analysis_requested',
    entityType: 'approval',
    entityId: id,
    details: { runId: a.runId, question: question.slice(0, 200) },
  });
  await recordEvent(a.runId, 'analysis', 'analysis.followup', { approvalId: id });
  return { question: q, answer: ans };
}

/** Assign to a reviewer or admin (or null to unassign). */
export async function assignApproval(id, userId, note, actor) {
  let assignedUser = null;
  await withTransaction(async (client) => {
    const a = await loadApproval(id, client);
    mustBePending(a);
    if (a.assignedTo && actor.role !== 'admin' && actor.id !== a.assignedTo.id) {
      throw new AppError('Only the assigned person or an admin can reassign this', 403, 'ASSIGNED_TO_OTHER');
    }
    let user = null;
    if (userId) {
      const { rows } = await client.query(`SELECT id, name, email, role FROM users WHERE id = $1`, [userId]);
      user = rows[0];
      if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND');
      if (!DECIDER_ROLES.includes(user.role)) {
        throw new AppError('Approvals can only be assigned to reviewers or admins', 400, 'NOT_A_REVIEWER');
      }
    }
    await client.query(
      `UPDATE approvals SET assigned_to = $2, assigned_by = $3, assigned_at = CASE WHEN $2::uuid IS NULL THEN NULL ELSE now() END WHERE id = $1`,
      [id, user?.id ?? null, user ? actor.email : null],
    );
    await addNote(client, id, 'assignment', actor.email, note ?? '', {
      from: a.assignedTo ? { name: a.assignedTo.name, email: a.assignedTo.email } : null,
      to: user ? { name: user.name, email: user.email } : null,
    });
    await recordAudit(client, {
      user: actor,
      action: user ? 'approval.assigned' : 'approval.unassigned',
      entityType: 'approval',
      entityId: id,
      details: { runId: a.runId, to: user?.email ?? null, from: a.assignedTo?.email ?? null },
    });
    assignedUser = user;
  });
  // Tell the new owner by email (background; a mail problem never blocks the assignment).
  if (assignedUser && assignedUser.id !== actor.id) notifyAssignedInBackground(id, assignedUser.id, actor);
  return getApprovalDetail(id);
}

export async function addComment(id, body, actor) {
  await loadApproval(id);
  const note = await addNote(null, id, 'comment', actor.email, body);
  await recordAudit(null, { user: actor, action: 'approval.commented', entityType: 'approval', entityId: id, details: {} });
  // @mentions in the comment: email the people named (background).
  resolveMentions(body).then((people) => { if (people.length) notifyMentionsInBackground({ people, commentId: noteUuid(note.id), author: actor, where: 'approval', body }); }).catch(() => {});
  return note;
}

/** People who can receive an approval. */
export async function listAssignable() {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, u.role,
            (SELECT count(*)::int FROM approvals a WHERE a.assigned_to = u.id AND a.status = 'pending') AS "openAssigned"
       FROM users u WHERE u.role IN ('admin', 'manager', 'reviewer') ORDER BY u.name`,
  );
  return rows;
}