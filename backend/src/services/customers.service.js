import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { offsetOf, buildPage } from '../utils/pagination.js';

const SELECT_FIELDS = `
  c.id,
  c.name,
  c.email,
  c.tier,
  c.created_at AS "createdAt",
  (SELECT count(*)::int FROM orders o WHERE o.customer_id = c.id) AS "orderCount",
  (SELECT count(*)::int FROM support_tickets t WHERE t.customer_id = c.id) AS "ticketCount",
  (SELECT COALESCE(SUM(p.amount), 0)::float
     FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE o.customer_id = c.id AND p.status = 'paid') AS "totalPaid"
`;

export async function listCustomers({ page, limit, tier, search }) {
  const where = [];
  const params = [];

  if (tier) {
    params.push(tier);
    where.push(`c.tier = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(c.name ILIKE $${params.length} OR c.email ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [count, data] = await Promise.all([
    query(`SELECT count(*)::int AS total FROM customers c ${whereSql}`, params),
    query(
      `SELECT ${SELECT_FIELDS} FROM customers c ${whereSql}
       ORDER BY c.created_at DESC, c.name
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offsetOf({ page, limit })],
    ),
  ]);

  return buildPage(data.rows, count.rows[0].total, { page, limit });
}

export async function getCustomerById(id) {
  const { rows } = await query(`SELECT ${SELECT_FIELDS} FROM customers c WHERE c.id = $1`, [id]);
  if (rows.length === 0) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }
  return rows[0];
}
