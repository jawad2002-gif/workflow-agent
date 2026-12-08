import { publish } from '../live/bus.js';
import { query } from '../db/pool.js';
import { offsetOf, buildPage } from '../utils/pagination.js';

/**
 * Records who did what. Pass a transaction client as `runner` to make the
 * audit row part of the same transaction, or null to use the pool.
 */
export async function recordAudit(runner, { user, action, entityType = null, entityId = null, details = {} }) {
  const q = runner ? runner.query.bind(runner) : query;
  // Announce to open screens so they refresh at once (ids only; the screens ask the API for the details).
  publish({ type: 'audit', action, entityType, entityId });
  await q(
    `INSERT INTO audit_log (user_id, user_email, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [user?.id ?? null, user?.email ?? null, action, entityType, entityId, JSON.stringify(details)],
  );
}

export async function listAudit({ limit }) {
  const { rows } = await query(
    `SELECT id, user_email AS "userEmail", action, entity_type AS "entityType",
            entity_id AS "entityId", details, created_at AS "createdAt"
       FROM audit_log
      ORDER BY created_at DESC, id DESC
      LIMIT $1`,
    [limit],
  );
  return rows;
}

// Builds the WHERE part for the audit search. "action" can be a full action (approval.edited)
// or just a group (approval) to match all actions that start with it.
function auditWhere({ q, action, user, entityType, entityId, from, to }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (action) (action.includes('.') ? add('action = ?', action) : add("action LIKE ? || '.%'", action));
  if (user) add('user_email ILIKE ?', `%${user}%`);
  if (entityType) add('entity_type = ?', entityType);
  if (entityId) add('entity_id = ?', entityId);
  if (from) add('created_at >= ?', from);
  if (to) add("created_at < ?::date + 1", to);
  if (q) add("(action ILIKE ? OR user_email ILIKE ? OR entity_id ILIKE ? OR details::text ILIKE ?)", `%${q}%`);
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

const AUDIT_COLS = `id, user_email AS "userEmail", action, entity_type AS "entityType",
            entity_id AS "entityId", details, created_at AS "createdAt"`;

export async function searchAudit({ page, limit, ...filters }) {
  const { sql, params } = auditWhere(filters);
  const [count, data] = await Promise.all([
    query(`SELECT count(*)::int AS total FROM audit_log ${sql}`, params),
    query(
      `SELECT ${AUDIT_COLS} FROM audit_log ${sql}
        ORDER BY created_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offsetOf({ page, limit })],
    ),
  ]);
  return buildPage(data.rows, count.rows[0].total, { page, limit });
}

// A spreadsheet can run a cell that starts with = + - or @ as a formula, so those cells get a leading '.
const cell = (v) => {
  let t = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return `"${t.replaceAll('"', '""')}"`;
};

export async function exportAuditCsv(filters) {
  const { sql, params } = auditWhere(filters);
  const { rows } = await query(`SELECT ${AUDIT_COLS} FROM audit_log ${sql} ORDER BY created_at DESC, id DESC LIMIT 5000`, params);
  const head = ['time', 'user', 'action', 'entity_type', 'entity_id', 'details'];
  const lines = rows.map((r) => [new Date(r.createdAt).toISOString(), r.userEmail, r.action, r.entityType, r.entityId, r.details].map(cell).join(','));
  return `\uFEFF${[head.join(','), ...lines].join('\r\n')}\r\n`;
}