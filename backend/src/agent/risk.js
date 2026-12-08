import { query } from '../db/pool.js';

// Risk Agent: scores every action that needs approval, before a human sees it.
// It uses fixed rules, not the AI model, so its scores cannot be talked into anything by the data.
// Each reason is a key (+ values) that the screen shows in English or Arabic.

export const LEVELS = [
  { level: 'low', below: 30 },
  { level: 'medium', below: 60 },
  { level: 'high', below: 85 },
  { level: 'critical', below: Infinity },
];

export const levelFor = (score) => LEVELS.find((l) => score < l.below).level;

async function assessEmail({ emailId }, db) {
  const { rows } = await db.query(
    `SELECT e.subject, e.body, c.tier, o.total_amount AS amount
       FROM email_outbox e
       JOIN customers c ON c.id = e.customer_id
       LEFT JOIN orders o ON o.id = e.order_id
      WHERE e.id = $1`,
    [emailId],
  );
  const e = rows[0];
  const reasons = [{ key: 'external_email' }];
  // A plain apology to a normal customer is low risk; asking for money, VIPs, promises and big orders raise it.
  let score = 20;
  if (!e) return { score, reasons };

  if (e.subject?.startsWith('Payment reminder')) {
    reasons.push({ key: 'payment_reminder' });
    score += 15;
  } else {
    reasons.push({ key: 'apology_email' });
  }
  if (e.tier === 'vip') {
    reasons.push({ key: 'vip_customer' });
    score += 15;
  }
  if (/\b\d{1,2}\s?%/.test(e.body ?? '')) {
    reasons.push({ key: 'mentions_discount' });
    score += 20;
  }
  const amount = Number(e.amount ?? 0);
  if (amount >= 500) {
    reasons.push({ key: 'large_order', params: { amount: amount.toFixed(2) } });
    score += 15;
  }
  return { score, reasons };
}

async function assessDiscount({ customerId, percent }, db) {
  const reasons = [{ key: 'gives_money', params: { percent } }];
  let score = 30 + percent * 2.5;
  const { rows } = await db.query('SELECT count(*)::int AS n FROM discount_codes WHERE customer_id = $1', [
    customerId,
  ]);
  if (rows[0]?.n > 0) {
    reasons.push({ key: 'had_discount_before', params: { n: rows[0].n } });
    score += 10;
  }
  if (percent > 15) {
    reasons.push({ key: 'above_15' });
    score += 5;
  }
  return { score, reasons };
}

// Writing into an outside system cannot be taken back by us, so it starts at "medium". Events that sound like
// money or deleting raise it to "high", which needs a manager. Many fields or a free-text reason raise it a little.
async function assessWebhook({ system, event, data = {} }, db) {
  const reasons = [{ key: 'external_write', params: { system } }];
  let score = 45;
  if (/(delete|remove|cancel|refund|charge|pay|credit|close|terminate)/i.test(event ?? '')) {
    reasons.push({ key: 'sensitive_event', params: { event } });
    score += 20;
  }
  const numbers = Object.values(data).filter((v) => typeof v === 'number');
  if (numbers.some((n) => Math.abs(n) >= 1000)) {
    reasons.push({ key: 'large_amount' });
    score += 10;
  }
  const first = await db.query('SELECT count(*)::int AS n FROM integration_deliveries WHERE integration = $1 AND status = $2', [system, 'sent']);
  if ((first.rows[0]?.n ?? 0) === 0) {
    reasons.push({ key: 'first_send', params: { system } });
    score += 5;
  }
  return { score, reasons };
}

/**
 * Returns { agent: 'risk', level, score, reasons } for one proposed action.
 * `db` can be a transaction client.
 */
export async function assessRisk(toolName, input, db = { query }) {
  let result;
  if (toolName === 'send_email') result = await assessEmail(input, db);
  else if (toolName === 'issue_discount') result = await assessDiscount(input, db);
  else if (toolName === 'send_to_system') result = await assessWebhook(input, db);
  else result = { score: 50, reasons: [{ key: 'unknown_action' }] };

  const score = Math.min(100, Math.round(result.score));
  return { agent: 'risk', level: levelFor(score), score, reasons: result.reasons, assessedAt: new Date().toISOString() };
}