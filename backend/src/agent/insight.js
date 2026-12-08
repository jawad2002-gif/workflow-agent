// Why an action was proposed, how sure we can be, and the records that back it up.
// Everything here is read from the database at the moment you open the approval,
// so the evidence is always current. Confidence uses fixed rules (no AI): every point
// added or removed is listed with its reason, so a reviewer can check it.
import { query } from '../db/pool.js';

const DELAY_HOURS = 48;
const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
const levelOf = (score) => (score >= 80 ? 'high' : score >= 55 ? 'medium' : 'low');
const ref = (id) => (id ? String(id).slice(0, 8) : null);
const hoursSince = (date) => Math.round((Date.now() - new Date(date).getTime()) / 3_600_000);

// Research steps of this run that looked at a given id (order or customer).
async function researchSteps(runId, id) {
  if (!id) return [];
  const { rows } = await query(
    `SELECT step_index AS "stepIndex", tool_name AS tool
       FROM agent_steps
      WHERE run_id = $1 AND status = 'success'
        AND tool_name NOT IN ('send_email', 'issue_discount')
        AND (input::text LIKE '%' || $2 || '%' OR output::text LIKE '%' || $2 || '%')
      ORDER BY step_index`,
    [runId, id],
  );
  return rows;
}

async function securityFlags(runId) {
  const { rows } = await query(
    `SELECT count(*)::int AS n FROM audit_log WHERE action = 'security.injection_suspected' AND entity_id = $1`,
    [String(runId)],
  );
  return rows[0].n;
}

async function orderFacts(orderId) {
  if (!orderId) return null;
  const { rows } = await query(
    `SELECT o.id, o.status, o.total_amount::float AS total, o.created_at,
            (SELECT p.status FROM payments p WHERE p.order_id = o.id ORDER BY p.paid_at DESC NULLS LAST LIMIT 1) AS payment,
            (SELECT p.paid_at FROM payments p WHERE p.order_id = o.id ORDER BY p.paid_at DESC NULLS LAST LIMIT 1) AS paid_at
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  return rows[0] ?? null;
}

async function emailInsight(approval) {
  const emailId = approval.payload?.input?.emailId;
  const { rows } = await query(
    `SELECT e.id, e.subject, e.status, e.order_id, e.customer_id, e.to_email, e.created_at,
            c.name, c.tier, c.email
       FROM email_outbox e JOIN customers c ON c.id = e.customer_id WHERE e.id = $1`,
    [emailId],
  );
  const email = rows[0];
  if (!email) return null;
  const kind = email.subject.startsWith('Payment reminder') ? 'reminder' : 'apology';
  const order = await orderFacts(email.order_id);
  const [steps, flags, history] = await Promise.all([
    researchSteps(approval.runId, email.order_id),
    securityFlags(approval.runId),
    query(
      `SELECT count(*)::int AS n, max(sent_at) AS last
         FROM email_outbox
        WHERE customer_id = $1 AND status = 'sent' AND id <> $2
          AND ($3::uuid IS NULL OR order_id = $3) AND (subject LIKE 'Payment reminder%') = $4`,
      [email.customer_id, email.id, email.order_id, kind === 'reminder'],
    ),
  ]);
  const sentBefore = history.rows[0].n;
  const hours = order ? hoursSince(order.created_at) : null;
  const delayed = order && ['pending', 'processing'].includes(order.status) && hours >= DELAY_HOURS;
  const paid = order?.payment === 'paid';

  const factors = [{ key: 'base', delta: 50 }];
  if (kind === 'apology') {
    factors.push(delayed ? { key: 'order_delayed', delta: 20, params: { days: Math.floor(hours / 24) } } : { key: 'order_not_delayed', delta: -25, params: { status: order?.status ?? '—' } });
    factors.push(paid ? { key: 'payment_confirmed', delta: 15 } : { key: 'payment_not_confirmed', delta: -20, params: { status: order?.payment ?? 'none' } });
  } else {
    factors.push(!paid ? { key: 'payment_unpaid', delta: 20, params: { status: order?.payment ?? 'none' } } : { key: 'payment_already_paid', delta: -30 });
    factors.push(order && order.status !== 'cancelled' ? { key: 'order_active', delta: 10 } : { key: 'order_cancelled', delta: -20 });
  }
  factors.push(steps.length ? { key: 'verified_by_research', delta: 10, params: { n: steps.length } } : { key: 'not_verified', delta: -10 });
  factors.push(sentBefore ? { key: 'already_emailed', delta: -25, params: { n: sentBefore } } : { key: 'first_contact', delta: 5 });
  if (flags) factors.push({ key: 'security_flag', delta: -20, params: { n: flags } });

  const reasoning = [];
  if (order) {
    reasoning.push(kind === 'apology'
      ? { key: delayed ? 'order_late' : 'order_not_late', params: { ref: ref(order.id), days: Math.floor(hours / 24), status: order.status } }
      : { key: 'order_owes', params: { ref: ref(order.id), amount: order.total, status: order.payment ?? 'none' } });
    if (kind === 'apology') reasoning.push({ key: paid ? 'order_paid' : 'order_unpaid', params: { amount: order.total } });
  }
  if (email.tier === 'vip') reasoning.push({ key: 'customer_vip', params: { name: email.name } });
  reasoning.push({ key: sentBefore ? 'contacted_before' : 'not_contacted', params: { n: sentBefore } });
  reasoning.push({ key: kind === 'apology' ? 'so_apology' : 'so_reminder' });

  const evidence = [
    {
      key: 'customer',
      rows: [['name', email.name], ['email', email.email], ['tier', email.tier]],
      steps: await researchSteps(approval.runId, email.customer_id),
    },
  ];
  if (order) {
    evidence.push({
      key: 'order',
      rows: [['ref', ref(order.id)], ['status', order.status], ['age', `${Math.floor(hours / 24)}d ${hours % 24}h`], ['amount', order.total]],
      steps,
    });
    evidence.push({
      key: 'payment',
      rows: [['status', order.payment ?? 'none'], ['paidAt', order.paid_at ? new Date(order.paid_at).toISOString().slice(0, 10) : '—']],
      steps: steps.filter((s) => s.tool === 'check_payment_status'),
    });
  }
  evidence.push({
    key: 'history',
    rows: [['sentBefore', sentBefore], ['lastSent', history.rows[0].last ? new Date(history.rows[0].last).toISOString().slice(0, 10) : '—']],
    steps: [],
  });
  evidence.push({ key: 'draft', rows: [['subject', email.subject], ['status', email.status]], steps: [] });

  return { kind, factors, reasoning, evidence, facts: { order, paid, delayed, hours, sentBefore, flags, tier: email.tier, name: email.name } };
}

async function discountInsight(approval) {
  const { customerId, percent, reason } = approval.payload?.input ?? {};
  const { rows } = await query('SELECT id, name, email, tier FROM customers WHERE id = $1', [customerId]);
  const c = rows[0];
  if (!c) return null;
  const [delayed, prior, steps, flags] = await Promise.all([
    query(
      `SELECT count(*)::int AS n FROM orders
        WHERE customer_id = $1 AND status IN ('pending', 'processing') AND created_at < now() - interval '${DELAY_HOURS} hours'`,
      [customerId],
    ),
    query(`SELECT count(*)::int AS n, max(percent)::int AS maxp FROM discount_codes WHERE customer_id = $1`, [customerId]),
    researchSteps(approval.runId, customerId),
    securityFlags(approval.runId),
  ]);
  const late = delayed.rows[0].n;
  const before = prior.rows[0].n;

  const factors = [{ key: 'base', delta: 50 }];
  factors.push(c.tier === 'vip' ? { key: 'vip_verified', delta: 15 } : { key: 'not_vip', delta: -40 });
  factors.push(late ? { key: 'has_delayed_order', delta: 15, params: { n: late } } : { key: 'no_delayed_order', delta: -20 });
  factors.push(before ? { key: 'prior_discounts', delta: -15, params: { n: before } } : { key: 'no_prior_discount', delta: 10 });
  if (percent <= 10) factors.push({ key: 'modest_percent', delta: 5, params: { percent } });
  else if (percent > 15) factors.push({ key: 'high_percent', delta: -10, params: { percent } });
  factors.push(steps.length ? { key: 'verified_by_research', delta: 5, params: { n: steps.length } } : { key: 'not_verified', delta: -10 });
  if (flags) factors.push({ key: 'security_flag', delta: -20, params: { n: flags } });

  const reasoning = [
    { key: 'discount_for', params: { name: c.name, tier: c.tier, percent } },
    { key: late ? 'discount_late_orders' : 'discount_no_late_orders', params: { n: late } },
    { key: before ? 'discount_had_before' : 'discount_first', params: { n: before, max: prior.rows[0].maxp ?? 0 } },
    { key: 'discount_reason', params: { reason: reason ?? '' } },
  ];
  const evidence = [
    { key: 'customer', rows: [['name', c.name], ['email', c.email], ['tier', c.tier]], steps },
    { key: 'orders', rows: [['delayedOrders', late]], steps },
    { key: 'discounts', rows: [['given', before], ['maxPercent', prior.rows[0].maxp ?? '—']], steps: [] },
    { key: 'request', rows: [['percent', `${percent}%`], ['reason', reason ?? '']], steps: [] },
  ];
  return { kind: 'discount', factors, reasoning, evidence, facts: { late, before, percent, tier: c.tier, name: c.name, flags } };
}

/** { confidence: {score, level, factors}, reasoning, evidence, findings, facts } or null if the records are gone. */
export async function buildInsight(approval) {
  const base =
    approval.actionType === 'send_email' ? await emailInsight(approval)
      : approval.actionType === 'issue_discount' ? await discountInsight(approval)
        : null;
  if (!base) return null;
  const { rows } = await query('SELECT analysis FROM agent_runs WHERE id = $1', [approval.runId]);
  const score = clamp(base.factors.reduce((s, f) => s + f.delta, 0));
  return {
    confidence: { score, level: levelOf(score), factors: base.factors },
    reasoning: base.reasoning,
    evidence: base.evidence,
    findings: rows[0]?.analysis ?? null,
    kind: base.kind,
    facts: base.facts,
  };
}
