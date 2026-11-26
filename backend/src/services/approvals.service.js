import { query, withTransaction } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { getTool } from '../tools/registry.js';
import { offsetOf, buildPage } from '../utils/pagination.js';
import { recordAudit } from './audit.service.js';
import { loadLimits, approvalExpiry, isExpired } from '../guardrails/policy.js';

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
    const expiresAt = approvalExpiry(r.createdAt, limits.approvalTtlHours);
    return {
      ...r,
      preview,
      expiresAt: expiresAt.toISOString(),
      expired: r.status === 'pending' && Date.now() > expiresAt.getTime(),
    };
  });
}

export async function listApprovals({ page, limit, status, runId }) {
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
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [count, data] = await Promise.all([
    query(`SELECT count(*)::int AS total FROM approvals a ${whereSql}`, params),
    query(
      `SELECT a.id, a.run_id AS "runId", a.action_type AS "actionType", a.payload, a.status, a.reason,
              a.decided_by AS "decidedBy", a.decided_at AS "decidedAt", a.created_at AS "createdAt",
              r.prompt AS "runPrompt"
         FROM approvals a JOIN agent_runs r ON r.id = a.run_id
         ${whereSql}
        ORDER BY a.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offsetOf({ page, limit })],
    ),
  ]);
  const rows = await attachPreviews(data.rows);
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
      `SELECT id, run_id, step_id, action_type, payload, status, created_at
         FROM approvals WHERE id = $1 FOR UPDATE`,
      [approvalId],
    );
    if (found.rows.length === 0) throw new AppError('Approval not found', 404, 'APPROVAL_NOT_FOUND');

    const approval = found.rows[0];
    if (approval.status !== 'pending') {
      throw new AppError(`This approval was already ${approval.status}`, 409, 'ALREADY_DECIDED');
    }
    // Old requests may describe a situation that has changed. They can be rejected, never approved.
    if (decision === 'approved' && isExpired(approval.created_at, limits.approvalTtlHours)) {
      throw new AppError(
        `This approval expired after ${limits.approvalTtlHours} hours. Reject it and run the agent again.`,
        410,
        'APPROVAL_EXPIRED',
      );
    }

    if (decision === 'approved') {
      const tool = getTool(approval.action_type);
      const started = performance.now();
      let output = null;
      let error = null;
      try {
        if (!tool) throw new Error(`Unknown tool: ${approval.action_type}`);
        output = await tool.execute(approval.payload.input, { runId: approval.run_id });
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