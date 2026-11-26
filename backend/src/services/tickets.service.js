import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { offsetOf, buildPage } from '../utils/pagination.js';

const SELECT_FIELDS = `
  t.id,
  t.subject,
  t.status,
  t.priority,
  t.created_at AS "createdAt",
  c.id AS "customerId",
  c.name AS "customerName",
  c.tier AS "customerTier"
`;

const FROM_CLAUSE = `FROM support_tickets t JOIN customers c ON c.id = t.customer_id`;

export async function listTickets({ page, limit, status, priority, customerId }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };

  if (status) add('t.status = ?', status);
  if (priority) add('t.priority = ?', priority);
  if (customerId) add('t.customer_id = ?', customerId);

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [count, data] = await Promise.all([
    query(`SELECT count(*)::int AS total ${FROM_CLAUSE} ${whereSql}`, params),
    query(
      `SELECT ${SELECT_FIELDS} ${FROM_CLAUSE} ${whereSql}
       ORDER BY t.created_at DESC, t.id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offsetOf({ page, limit })],
    ),
  ]);

  return buildPage(data.rows, count.rows[0].total, { page, limit });
}

export async function getTicketById(id) {
  const { rows } = await query(`SELECT ${SELECT_FIELDS} ${FROM_CLAUSE} WHERE t.id = $1`, [id]);
  if (rows.length === 0) {
    throw new AppError('Ticket not found', 404, 'TICKET_NOT_FOUND');
  }
  return rows[0];
}

export async function createTicket({ customerId, subject, priority }) {
  const customer = await query('SELECT 1 FROM customers WHERE id = $1', [customerId]);
  if (customer.rowCount === 0) {
    throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }
  const { rows } = await query(
    `INSERT INTO support_tickets (customer_id, subject, priority)
     VALUES ($1, $2, $3) RETURNING id`,
    [customerId, subject, priority],
  );
  return getTicketById(rows[0].id);
}

export async function updateTicket(id, { status, priority }) {
  const sets = [];
  const params = [id];
  if (status) {
    params.push(status);
    sets.push(`status = $${params.length}`);
  }
  if (priority) {
    params.push(priority);
    sets.push(`priority = $${params.length}`);
  }
  const result = await query(
    `UPDATE support_tickets SET ${sets.join(', ')} WHERE id = $1`,
    params,
  );
  if (result.rowCount === 0) {
    throw new AppError('Ticket not found', 404, 'TICKET_NOT_FOUND');
  }
  return getTicketById(id);
}
