import { query } from '../db/pool.js';
import { getCustomerById } from './customers.service.js';

const DELAY_HOURS = 48;
const UNPAID = new Set(['pending', 'failed', 'none']);

/** Everything the customer card shows, in one round trip. */
export async function getCustomerOverview(id) {
  const customer = await getCustomerById(id);

  const [orders, emails, tickets, discounts] = await Promise.all([
    query(
      `SELECT o.id, o.status, o.total_amount::float AS total, o.created_at AS "createdAt",
              floor(extract(epoch FROM (now() - o.created_at)) / 3600)::int AS hours_old,
              COALESCE((SELECT p.status FROM payments p WHERE p.order_id = o.id
                         ORDER BY p.paid_at DESC NULLS LAST LIMIT 1), 'none') AS payment_status
         FROM orders o WHERE o.customer_id = $1
        ORDER BY o.created_at DESC LIMIT 20`,
      [id],
    ),
    query(
      `SELECT id, subject, status, created_at AS "createdAt", sent_at AS "sentAt"
         FROM email_outbox WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [id],
    ),
    query(
      `SELECT id, subject, status, priority, created_at AS "createdAt"
         FROM support_tickets WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 10`,
      [id],
    ),
    query(
      `SELECT code, percent, reason, expires_at AS "expiresAt", created_at AS "createdAt"
         FROM discount_codes WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 5`,
      [id],
    ),
  ]);

  const orderList = orders.rows.map((r) => ({
    orderId: r.id,
    status: r.status,
    totalAmount: r.total,
    createdAt: r.createdAt,
    hoursOld: r.hours_old,
    paymentStatus: r.payment_status,
    delayed: ['pending', 'processing'].includes(r.status) && r.hours_old >= DELAY_HOURS,
    unpaid: r.status !== 'cancelled' && UNPAID.has(r.payment_status),
  }));

  return {
    customer,
    summary: {
      orders: orderList.length,
      paid: orderList.filter((o) => o.paymentStatus === 'paid').length,
      unpaid: orderList.filter((o) => o.unpaid).length,
      delayed: orderList.filter((o) => o.delayed).length,
      unpaidAmount: Number(orderList.filter((o) => o.unpaid).reduce((s, o) => s + o.totalAmount, 0).toFixed(2)),
    },
    orders: orderList,
    emails: emails.rows,
    tickets: tickets.rows,
    discounts: discounts.rows,
  };
}
