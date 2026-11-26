import { z } from 'zod';
import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { listOrders, getOrderById } from '../services/orders.service.js';
import { getCustomerById } from '../services/customers.service.js';

const uuid = z.string().uuid();

export const getDelayedOrdersTool = {
  name: 'get_delayed_orders',
  description:
    'List orders that are still pending or processing and older than the given number of hours. ' +
    'Returns the oldest first, including each customer and the payment status of the order.',
  requiresApproval: false,
  inputSchema: z
    .object({
      hours: z.number().int().min(1).max(8760).default(48).describe('Minimum order age in hours'),
      limit: z.number().int().min(1).max(50).default(20).describe('Maximum number of orders to return'),
    })
    .strict(),
  async execute({ hours, limit }) {
    const result = await listOrders({
      page: 1,
      limit,
      olderThanHours: hours,
      delayedOnly: true,
      sort: 'oldest',
    });
    return {
      total: result.pagination.total,
      returned: result.data.length,
      orders: result.data.map((o) => ({
        orderId: o.id,
        status: o.status,
        hoursOld: o.hoursOld,
        totalAmount: o.totalAmount,
        paymentStatus: o.paymentStatus,
        customerId: o.customerId,
        customerName: o.customerName,
        customerEmail: o.customerEmail,
        customerTier: o.customerTier,
      })),
    };
  },
};

export const checkPaymentStatusTool = {
  name: 'check_payment_status',
  description: 'Get the payment records and overall payment status for a single order.',
  requiresApproval: false,
  inputSchema: z.object({ orderId: uuid.describe('The order id') }).strict(),
  async execute({ orderId }) {
    const order = await query('SELECT status, total_amount::float AS total FROM orders WHERE id = $1', [orderId]);
    if (order.rowCount === 0) throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');

    const { rows } = await query(
      `SELECT status, amount::float AS amount, paid_at AS "paidAt"
         FROM payments WHERE order_id = $1
        ORDER BY paid_at DESC NULLS LAST`,
      [orderId],
    );
    return {
      orderId,
      orderStatus: order.rows[0].status,
      orderTotal: order.rows[0].total,
      paymentStatus: rows[0]?.status ?? 'none',
      payments: rows,
    };
  },
};

export const getCustomerProfileTool = {
  name: 'get_customer_profile',
  description: 'Get a customer profile: tier (standard or vip), email, order count, ticket count and total paid.',
  requiresApproval: false,
  inputSchema: z.object({ customerId: uuid.describe('The customer id') }).strict(),
  async execute({ customerId }) {
    return getCustomerById(customerId);
  },
};

export const draftApologyEmailTool = {
  name: 'draft_apology_email',
  description:
    'Create a DRAFT apology email for a delayed order. Nothing is sent. ' +
    'Refuses if the order has not been paid. Optionally mentions a discount percentage.',
  requiresApproval: false,
  inputSchema: z
    .object({
      orderId: uuid.describe('The delayed order id'),
      discountPercent: z.number().int().min(0).max(20).default(0).describe('Discount to mention (0 = none)'),
    })
    .strict(),
  async execute({ orderId, discountPercent }, { runId }) {
    const order = await getOrderById(orderId);

    if (order.paymentStatus !== 'paid') {
      throw new AppError(
        `Order payment status is "${order.paymentStatus}". Apologies are only drafted for paid orders.`,
        409,
        'ORDER_NOT_PAID',
      );
    }

    const firstName = order.customerName.split(' ')[0];
    const days = Math.max(1, Math.round(order.hoursOld / 24));
    const subject = 'We are sorry about the delay with your order';
    const discountLine =
      discountPercent > 0
        ? `\nAs a thank-you for your patience, we will send you a ${discountPercent}% discount code for your next order.\n`
        : '';
    const body =
      `Dear ${firstName},\n\n` +
      `We are sorry that your order (ref. ${orderId.slice(0, 8)}) is taking longer than expected. ` +
      `It was placed ${days} day(s) ago and we are working to get it to you as soon as possible.\n` +
      discountLine +
      `\nThank you for your understanding.\nCustomer Support Team`;

    const { rows } = await query(
      `INSERT INTO email_outbox (run_id, customer_id, order_id, to_email, subject, body)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [runId, order.customerId, orderId, order.customerEmail, subject, body],
    );

    return {
      emailId: rows[0].id,
      to: order.customerEmail,
      customerName: order.customerName,
      subject,
      body,
      discountPercent,
      status: 'draft',
    };
  },
};
