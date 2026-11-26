import { z } from 'zod';
import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { getOrderById } from '../services/orders.service.js';
import { getCustomerById } from '../services/customers.service.js';

const uuid = z.string().uuid();
const DELAY_HOURS = 48;
const UNPAID_STATUSES = new Set(['pending', 'failed', 'none']);
const REMINDER_SUBJECT = 'Payment reminder for your order';

export const getCustomerOrdersTool = {
  name: 'get_customer_orders',
  description:
    'List all orders of one customer (newest first) with payment status, age in hours, whether the order is ' +
    'delayed (still pending or processing after 48 hours) and whether it is unpaid. ' +
    'Use it to answer questions like "did this customer pay?" or "does this customer have a problem?".',
  requiresApproval: false,
  inputSchema: z.object({ customerId: uuid.describe('The customer id') }).strict(),
  async execute({ customerId }) {
    const customer = await getCustomerById(customerId);
    const { rows } = await query(
      `SELECT o.id, o.status, o.total_amount::float AS total,
              floor(extract(epoch FROM (now() - o.created_at)) / 3600)::int AS hours_old,
              COALESCE(
                (SELECT p.status FROM payments p WHERE p.order_id = o.id
                  ORDER BY p.paid_at DESC NULLS LAST LIMIT 1),
                'none') AS payment_status
         FROM orders o
        WHERE o.customer_id = $1
        ORDER BY o.created_at DESC
        LIMIT 20`,
      [customerId],
    );

    const orders = rows.map((r) => ({
      orderId: r.id,
      status: r.status,
      totalAmount: r.total,
      hoursOld: r.hours_old,
      paymentStatus: r.payment_status,
      delayed: ['pending', 'processing'].includes(r.status) && r.hours_old >= DELAY_HOURS,
      unpaid: r.status !== 'cancelled' && UNPAID_STATUSES.has(r.payment_status),
    }));

    return {
      customer: { id: customerId, name: customer.name, email: customer.email, tier: customer.tier },
      orders,
      summary: {
        total: orders.length,
        paid: orders.filter((o) => o.paymentStatus === 'paid').length,
        unpaid: orders.filter((o) => o.unpaid).length,
        delayed: orders.filter((o) => o.delayed).length,
      },
    };
  },
};

export const draftPaymentReminderTool = {
  name: 'draft_payment_reminder',
  description:
    'Create a DRAFT payment reminder email for an order that has not been paid. Nothing is sent. ' +
    'Refuses if the order is already paid, refunded or cancelled, or if a reminder was already sent in the last 7 days. ' +
    'Use send_email (needs human approval) to send the draft.',
  requiresApproval: false,
  inputSchema: z.object({ orderId: uuid.describe('The unpaid order id') }).strict(),
  async execute({ orderId }, { runId } = {}) {
    const order = await getOrderById(orderId);

    if (order.paymentStatus === 'paid') {
      throw new AppError('This order is already paid. No reminder needed.', 409, 'ORDER_ALREADY_PAID');
    }
    if (order.paymentStatus === 'refunded') {
      throw new AppError('This order was refunded. No reminder needed.', 409, 'ORDER_REFUNDED');
    }
    if (order.status === 'cancelled') {
      throw new AppError('This order was cancelled. No reminder needed.', 409, 'ORDER_CANCELLED');
    }

    const recent = await query(
      `SELECT 1 FROM email_outbox
        WHERE order_id = $1 AND subject = $2 AND status = 'sent'
          AND sent_at > now() - interval '7 days'
        LIMIT 1`,
      [orderId, REMINDER_SUBJECT],
    );
    if (recent.rowCount > 0) {
      throw new AppError('A payment reminder for this order was already sent this week.', 409, 'REMINDER_ALREADY_SENT');
    }

    const pending = await query(
      `SELECT 1 FROM approvals a JOIN email_outbox e ON a.payload->'input'->>'emailId' = e.id::text
        WHERE a.status = 'pending' AND e.order_id = $1 AND e.subject = $2 LIMIT 1`,
      [orderId, REMINDER_SUBJECT],
    );
    if (pending.rowCount > 0) {
      throw new AppError('A payment reminder for this order is already waiting for approval.', 409, 'REMINDER_ALREADY_PENDING');
    }
    const firstName = order.customerName.split(' ')[0];
    const total = Number(order.totalAmount);
    const amountText = Number.isFinite(total) ? ` (total ${total.toFixed(2)})` : '';
    const body =
      `Dear ${firstName},\n\n` +
      `Our records show that the payment for your order (ref. ${orderId.slice(0, 8)})${amountText} has not been completed yet.\n\n` +
      `Please complete the payment at your earliest convenience so we can continue processing your order. ` +
      `If you have already paid, please ignore this message or reply to let us know.\n\n` +
      `Thank you,\nCustomer Support Team`;

    const { rows } = await query(
      `INSERT INTO email_outbox (run_id, customer_id, order_id, to_email, subject, body)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [runId ?? null, order.customerId, orderId, order.customerEmail, REMINDER_SUBJECT, body],
    );

    return {
      emailId: rows[0].id,
      to: order.customerEmail,
      customerName: order.customerName,
      subject: REMINDER_SUBJECT,
      body,
      status: 'draft',
    };
  },
};