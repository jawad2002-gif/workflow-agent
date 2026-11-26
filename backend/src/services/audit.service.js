import { query } from '../db/pool.js';

/**
 * Records who did what. Pass a transaction client as `runner` to make the
 * audit row part of the same transaction, or null to use the pool.
 */
export async function recordAudit(runner, { user, action, entityType = null, entityId = null, details = {} }) {
  const q = runner ? runner.query.bind(runner) : query;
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