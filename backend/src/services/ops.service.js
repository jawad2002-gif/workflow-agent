import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from './audit.service.js';
import { notifyTaskAssignedInBackground } from './notifications.service.js';

// ---------- Inventory ----------
export async function listProducts({ lowOnly = false, search = '' } = {}) {
  const { rows } = await query(
    `SELECT id, sku, name, stock, reorder_level AS "reorderLevel", price::float AS price, updated_at AS "updatedAt",
            CASE WHEN stock = 0 THEN 'out' WHEN stock <= reorder_level THEN 'low' ELSE 'ok' END AS state
       FROM products
      WHERE ($1::boolean = false OR stock <= reorder_level)
        AND ($2 = '' OR sku ILIKE '%' || $2 || '%' OR name ILIKE '%' || $2 || '%')
      ORDER BY (stock <= reorder_level) DESC, sku`,
    [lowOnly, search.replace(/[%_\\]/g, '')],
  );
  return rows;
}

export async function adjustStock(id, { stock, reorderLevel }, user) {
  const { rows } = await query(
    `UPDATE products SET stock = COALESCE($2, stock), reorder_level = COALESCE($3, reorder_level), updated_at = now()
      WHERE id = $1 RETURNING id, sku, stock, reorder_level AS "reorderLevel"`,
    [id, stock ?? null, reorderLevel ?? null],
  );
  if (!rows[0]) throw new AppError('Product not found', 404, 'PRODUCT_NOT_FOUND');
  await recordAudit(null, { user, action: 'ops.inventory_adjusted', entityType: 'product', entityId: id, details: { sku: rows[0].sku, stock: rows[0].stock, reorderLevel: rows[0].reorderLevel } });
  return rows[0];
}

// ---------- Tasks ----------
const TASK_SELECT = `t.id, t.title, t.details, t.priority, t.status, t.due_date::text AS "dueDate", t.run_id AS "runId",
  t.created_by AS "createdBy", t.created_at AS "createdAt", t.done_at AS "doneAt",
  CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'email', u.email) END AS assignee,
  (SELECT count(*)::int FROM comments c WHERE c.entity_type = 'task' AND c.entity_id = t.id) AS comments`;
const TASK_FROM = 'FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id';

async function loadTask(id) {
  const { rows } = await query(`SELECT ${TASK_SELECT} ${TASK_FROM} WHERE t.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function listTasks({ status, assignedTo } = {}) {
  const { rows } = await query(
    `SELECT ${TASK_SELECT} ${TASK_FROM}
      WHERE ($1::text IS NULL OR t.status = $1) AND ($2::uuid IS NULL OR t.assignee_id = $2)
      ORDER BY (t.status = 'open') DESC, t.created_at DESC LIMIT 200`,
    [status ?? null, assignedTo ?? null],
  );
  return rows;
}

async function checkAssignee(userId) {
  if (!userId) return;
  const { rowCount } = await query('SELECT 1 FROM users WHERE id = $1 AND active', [userId]);
  if (!rowCount) throw new AppError('That person does not exist or is turned off', 400, 'BAD_ASSIGNEE');
}

export async function createTask({ title, details = null, priority = 'normal', dueDate = null, assigneeId = null }, { user = null, runId = null, by = null } = {}) {
  await checkAssignee(assigneeId);
  const { rows } = await query(
    `INSERT INTO tasks (title, details, priority, due_date, run_id, created_by, assignee_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [title, details, priority, dueDate, runId, by ?? user?.email ?? null, assigneeId],
  );
  const task = await loadTask(rows[0].id);
  await recordAudit(null, { user, action: 'ops.task_created', entityType: 'task', entityId: task.id, details: { title, priority, runId, by: by ?? user?.email ?? 'agent', assignee: task.assignee?.email ?? null } });
  if (assigneeId && assigneeId !== user?.id) notifyTaskAssignedInBackground(task.id, assigneeId, user ?? { email: 'the agent' });
  return task;
}

// Change the status and/or the assignee. assigneeId: a person, or null to unassign; leave it out to keep it.
export async function updateTask(id, { status, assigneeId }, user) {
  const cur = await loadTask(id);
  if (!cur) throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');
  if (assigneeId !== undefined) await checkAssignee(assigneeId);
  await query(
    `UPDATE tasks SET status = COALESCE($2, status),
            done_at = CASE WHEN COALESCE($2, status) = 'done' THEN COALESCE(done_at, now()) ELSE NULL END,
            assignee_id = CASE WHEN $3::boolean THEN $4::uuid ELSE assignee_id END
      WHERE id = $1`,
    [id, status ?? null, assigneeId !== undefined, assigneeId ?? null],
  );
  const task = await loadTask(id);
  if (status && status !== cur.status) {
    await recordAudit(null, { user, action: 'ops.task_done', entityType: 'task', entityId: id, details: { title: task.title, status } });
  }
  if (assigneeId !== undefined && (assigneeId ?? null) !== (cur.assignee?.id ?? null)) {
    await recordAudit(null, { user, action: 'ops.task_assigned', entityType: 'task', entityId: id, details: { title: task.title, from: cur.assignee?.email ?? null, to: task.assignee?.email ?? null } });
    if (assigneeId && assigneeId !== user?.id) notifyTaskAssignedInBackground(id, assigneeId, user);
  }
  return task;
}

// ---------- Record lookup for agents (fixed list of tables and columns) ----------
const ENTITIES = {
  customers: {
    select: 'id, name, email, tier, created_at AS "createdAt"',
    from: 'customers', filters: { tier: 'tier' }, search: ['name', 'email'], order: 'created_at DESC',
  },
  orders: {
    select: `o.id, c.name AS customer, o.status, o.total_amount::float AS total, o.created_at AS "createdAt"`,
    from: 'orders o JOIN customers c ON c.id = o.customer_id', filters: { status: 'o.status' }, search: ['c.name'], order: 'o.created_at DESC',
  },
  tickets: {
    select: `t.id, t.subject, c.name AS customer, t.status, t.priority, t.created_at AS "createdAt"`,
    from: 'support_tickets t JOIN customers c ON c.id = t.customer_id', filters: { status: 't.status', priority: 't.priority' }, search: ['t.subject', 'c.name'], order: 't.created_at DESC',
  },
  products: {
    select: 'sku, name, stock, reorder_level AS "reorderLevel", price::float AS price',
    from: 'products', filters: {}, search: ['sku', 'name'], order: 'sku',
  },
  tasks: {
    select: 'id, title, priority, status, due_date::text AS "dueDate"',
    from: 'tasks', filters: { status: 'status', priority: 'priority' }, search: ['title'], order: 'created_at DESC',
  },
};
export const ENTITY_NAMES = Object.keys(ENTITIES);
export const entityFilters = (entity) => Object.keys(ENTITIES[entity]?.filters ?? {});

export async function queryRecords({ entity, filters = {}, search = '', limit = 20 }) {
  const def = Object.hasOwn(ENTITIES, entity) ? ENTITIES[entity] : null;
  if (!def) throw new AppError('Unknown record type', 400, 'UNKNOWN_ENTITY');
  const where = [];
  const params = [];
  for (const [key, value] of Object.entries(filters)) {
    if (!Object.hasOwn(def.filters, key)) throw new AppError(`You cannot filter ${entity} by "${key}". Allowed: ${Object.keys(def.filters).join(', ') || 'none'}`, 400, 'BAD_FILTER');
    params.push(String(value));
    where.push(`${def.filters[key]} = $${params.length}`);
  }
  const term = search.replace(/[%_\\]/g, '').trim();
  if (term) {
    params.push(`%${term}%`);
    where.push(`(${def.search.map((c) => `${c} ILIKE $${params.length}`).join(' OR ')})`);
  }
  params.push(Math.min(Math.max(limit, 1), 50));
  const sql = `SELECT ${def.select} FROM ${def.from} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${def.order} LIMIT $${params.length}`;
  const { rows } = await query(sql, params);
  return rows;
}