import { query, withTransaction } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { offsetOf, buildPage } from '../utils/pagination.js';

const SELECT_FIELDS = `
  o.id,
  o.status,
  o.total_amount::float AS "totalAmount",
  o.created_at AS "createdAt",
  o.updated_at AS "updatedAt",
  ROUND(EXTRACT(EPOCH FROM (now() - o.created_at)) / 3600)::int AS "hoursOld",
  c.id AS "customerId",
  c.name AS "customerName",
  c.email AS "customerEmail",
  c.tier AS "customerTier",
  p.status AS "paymentStatus"
`;

const FROM_CLAUSE = `
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
  LEFT JOIN LATERAL (
    SELECT status FROM payments
    WHERE order_id = o.id
    ORDER BY paid_at DESC NULLS LAST
    LIMIT 1
  ) p ON true
`;

export async function listOrders(filters) {
  const { page, limit, status, customerId, paymentStatus, olderThanHours, delayedOnly, sort } = filters;

  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };

  if (status) add('o.status = ?', status);
  if (customerId) add('o.customer_id = ?', customerId);
  if (paymentStatus) add('p.status = ?', paymentStatus);
  if (olderThanHours) add("o.created_at < now() - (?::int * interval '1 hour')", olderThanHours);
  if (delayedOnly) where.push("o.status IN ('pending', 'processing')");

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderBy = sort === 'oldest' ? 'o.created_at ASC' : 'o.created_at DESC';

  const [count, data] = await Promise.all([
    query(`SELECT count(*)::int AS total ${FROM_CLAUSE} ${whereSql}`, params),
    query(
      `SELECT ${SELECT_FIELDS} ${FROM_CLAUSE} ${whereSql}
       ORDER BY ${orderBy}, o.id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offsetOf({ page, limit })],
    ),
  ]);

  return buildPage(data.rows, count.rows[0].total, { page, limit });
}

export async function getOrderById(id) {
  const { rows } = await query(`SELECT ${SELECT_FIELDS} ${FROM_CLAUSE} WHERE o.id = $1`, [id]);
  if (rows.length === 0) {
    throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
  }
  return rows[0];
}

export async function updateOrderStatus(id, status) {
  await withTransaction(async (client) => {
    const { rows } = await client.query('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [id]);
    if (rows.length === 0) {
      throw new AppError('Order not found', 404, 'ORDER_NOT_FOUND');
    }
    if (['delivered', 'cancelled'].includes(rows[0].status)) {
      throw new AppError(
        `Order is already ${rows[0].status} and cannot be changed`,
        409,
        'INVALID_STATE',
      );
    }
    await client.query('UPDATE orders SET status = $2, updated_at = now() WHERE id = $1', [id, status]);
  });
  return getOrderById(id);
}
