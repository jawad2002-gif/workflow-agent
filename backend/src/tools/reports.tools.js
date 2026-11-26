import { z } from 'zod';
import { query } from '../db/pool.js';

// An order counts as unpaid when its latest payment is pending, failed or missing.
// Cancelled orders are never unpaid. This is the same rule as get_customer_orders.
const FROM = `
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  LEFT JOIN LATERAL (
    SELECT p.status FROM payments p
     WHERE p.order_id = o.id
     ORDER BY p.paid_at DESC NULLS LAST
     LIMIT 1
  ) pay ON true
  WHERE o.status <> 'cancelled'
    AND COALESCE(pay.status, 'none') IN ('pending', 'failed', 'none')
    AND ($1::text IS NULL OR c.tier = $1)`;

export const getUnpaidOrdersTool = {
  name: 'get_unpaid_orders',
  description:
    'List unpaid orders across ALL customers (oldest first), with the customer name, email, tier, amount, age in hours ' +
    'and payment status. Optionally only VIP or only standard customers. ' +
    'Use it for questions like "who has not paid?" or "which VIP customers have unpaid orders?". ' +
    'It only reads data. To remind a customer, draft a payment reminder for the order.',
  requiresApproval: false,
  inputSchema: z
    .object({
      tier: z.enum(['standard', 'vip']).optional().describe('Only customers of this tier'),
      limit: z.number().int().min(1).max(50).default(20).describe('How many orders to return (max 50)'),
    })
    .strict(),
  async execute({ tier, limit }) {
    const t = tier ?? null;
    const [rows, totals] = await Promise.all([
      query(
        `SELECT o.id, o.status, o.total_amount::float AS total,
                floor(extract(epoch FROM (now() - o.created_at)) / 3600)::int AS hours_old,
                c.id AS customer_id, c.name, c.email, c.tier,
                COALESCE(pay.status, 'none') AS payment_status
         ${FROM}
         ORDER BY o.created_at ASC
         LIMIT $2`,
        [t, limit],
      ),
      query(
        `SELECT count(*)::int AS orders, count(DISTINCT c.id)::int AS customers,
                COALESCE(sum(o.total_amount), 0)::float AS amount
         ${FROM}`,
        [t],
      ),
    ]);

    return {
      total: totals.rows[0].orders,
      customerCount: totals.rows[0].customers,
      totalAmount: totals.rows[0].amount,
      returned: rows.rows.length,
      orders: rows.rows.map((r) => ({
        orderId: r.id,
        customerId: r.customer_id,
        customerName: r.name,
        customerEmail: r.email,
        customerTier: r.tier,
        status: r.status,
        totalAmount: r.total,
        hoursOld: r.hours_old,
        paymentStatus: r.payment_status,
      })),
    };
  },
};
