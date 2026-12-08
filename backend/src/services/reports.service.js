import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';

// Ready-made reports. Every report is one fixed, read-only query: nothing here takes SQL from outside.
const MAX_ROWS = 5000;
const col = (key, label) => ({ key, label });

const ORDERS_BASE = `
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  LEFT JOIN LATERAL (SELECT status FROM payments p WHERE p.order_id = o.id ORDER BY paid_at DESC NULLS LAST LIMIT 1) pay ON true`;

export const REPORTS = {
  orders: {
    title: 'All orders',
    columns: [col('id', 'Order'), col('customer', 'Customer'), col('email', 'Email'), col('status', 'Status'), col('total', 'Total'), col('payment', 'Payment'), col('created', 'Created')],
    sql: `SELECT o.id, c.name AS customer, c.email, o.status, o.total_amount::float AS total,
                 COALESCE(pay.status, 'none') AS payment, o.created_at AS created
          ${ORDERS_BASE} ORDER BY o.created_at DESC LIMIT ${MAX_ROWS}`,
  },
  unpaid: {
    title: 'Unpaid orders',
    columns: [col('id', 'Order'), col('customer', 'Customer'), col('email', 'Email'), col('tier', 'Tier'), col('total', 'Total'), col('days', 'Days old'), col('payment', 'Payment')],
    sql: `SELECT o.id, c.name AS customer, c.email, c.tier, o.total_amount::float AS total,
                 floor(extract(epoch FROM now() - o.created_at) / 86400)::int AS days,
                 COALESCE(pay.status, 'none') AS payment
          ${ORDERS_BASE}
          WHERE o.status <> 'cancelled' AND COALESCE(pay.status, 'none') <> 'paid'
          ORDER BY o.created_at ASC LIMIT ${MAX_ROWS}`,
  },
  customers: {
    title: 'Customers',
    columns: [col('name', 'Name'), col('email', 'Email'), col('tier', 'Tier'), col('orders', 'Orders'), col('spent', 'Total ordered'), col('since', 'Customer since')],
    sql: `SELECT c.name, c.email, c.tier, count(o.id)::int AS orders,
                 COALESCE(sum(o.total_amount), 0)::float AS spent, c.created_at AS since
          FROM customers c LEFT JOIN orders o ON o.customer_id = c.id AND o.status <> 'cancelled'
          GROUP BY c.id ORDER BY spent DESC LIMIT ${MAX_ROWS}`,
  },
  inventory: {
    title: 'Inventory',
    columns: [col('sku', 'SKU'), col('name', 'Product'), col('stock', 'In stock'), col('reorder', 'Reorder at'), col('price', 'Price'), col('state', 'State')],
    sql: `SELECT sku, name, stock, reorder_level AS reorder, price::float AS price,
                 CASE WHEN stock = 0 THEN 'out of stock' WHEN stock <= reorder_level THEN 'low' ELSE 'ok' END AS state
          FROM products ORDER BY (stock <= reorder_level) DESC, sku LIMIT ${MAX_ROWS}`,
  },
  tickets: {
    title: 'Support tickets',
    columns: [col('subject', 'Subject'), col('customer', 'Customer'), col('status', 'Status'), col('priority', 'Priority'), col('created', 'Created')],
    sql: `SELECT t.subject, c.name AS customer, t.status, t.priority, t.created_at AS created
          FROM support_tickets t JOIN customers c ON c.id = t.customer_id
          ORDER BY t.created_at DESC LIMIT ${MAX_ROWS}`,
  },
  tasks: {
    title: 'Tasks',
    columns: [col('title', 'Task'), col('priority', 'Priority'), col('status', 'Status'), col('due', 'Due'), col('by', 'Created by'), col('created', 'Created')],
    sql: `SELECT title, priority, status, due_date::text AS due, created_by AS by, created_at AS created
          FROM tasks ORDER BY (status = 'open') DESC, created_at DESC LIMIT ${MAX_ROWS}`,
  },
};

export const reportNames = () => Object.keys(REPORTS);
export const listReports = () => reportNames().map((name) => ({ name, title: REPORTS[name].title, columns: REPORTS[name].columns.map((c) => c.label) }));

export async function runReport(name) {
  const def = Object.hasOwn(REPORTS, name) ? REPORTS[name] : null;
  if (!def) throw new AppError('Unknown report', 404, 'REPORT_NOT_FOUND');
  const { rows } = await query(def.sql);
  return { name, title: def.title, columns: def.columns, rows };
}

// One invoice for one order, as simple rows (field / value).
export async function invoiceFor(orderId) {
  const { rows } = await query(
    `SELECT o.id, o.total_amount::float AS total, o.created_at, o.status,
            c.name, c.email, COALESCE(pay.status, 'none') AS payment, pay.paid_at
       FROM orders o JOIN customers c ON c.id = o.customer_id
       LEFT JOIN LATERAL (SELECT status, paid_at FROM payments p WHERE p.order_id = o.id ORDER BY paid_at DESC NULLS LAST LIMIT 1) pay ON true
      WHERE o.id = $1`,
    [orderId],
  );
  const o = rows[0];
  if (!o) throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  const number = `INV-${o.id.slice(0, 8).toUpperCase()}`;
  const data = [
    ['Invoice number', number], ['Invoice date', o.created_at], ['Customer', o.name], ['Email', o.email],
    ['Order status', o.status], ['Amount due', o.payment === 'paid' ? 0 : o.total], ['Order total', o.total],
    ['Payment status', o.payment === 'paid' ? 'Paid' : 'Not paid'],
  ].map(([field, value]) => ({ field, value }));
  return { name: number, title: `Invoice ${number}`, columns: [col('field', 'Field'), col('value', 'Value')], rows: data };
}