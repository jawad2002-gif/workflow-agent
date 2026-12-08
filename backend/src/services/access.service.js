import { query, withTransaction } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { hashPassword } from './auth.service.js';
import { recordAudit } from './audit.service.js';
import { ROLES } from '../access/permissions.js';
import { encryptSecret, decryptSecret } from './secrets.js';

const PUBLIC = 'id, email, name, role, active, created_at AS "createdAt"';

export async function listUsers() {
  const { rows } = await query(`SELECT ${PUBLIC} FROM users ORDER BY created_at, email`);
  return rows;
}

async function activeAdminCount(db) {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND active");
  return rows[0].n;
}

export async function createUser({ email, name, role, password }, actor) {
  if (!ROLES.includes(role)) throw new AppError('Unknown role', 400, 'VALIDATION_ERROR');
  return withTransaction(async (client) => {
    const dup = await client.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
    if (dup.rowCount) throw new AppError('That email already has an account', 409, 'EMAIL_TAKEN');
    const { rows } = await client.query(
      `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING ${PUBLIC}`,
      [email.toLowerCase(), name, role, hashPassword(password)],
    );
    await recordAudit(client, { user: actor, action: 'user.created', entityType: 'user', entityId: rows[0].id, details: { email: rows[0].email, role } });
    return rows[0];
  });
}

export async function updateUser(id, { role, active, name }, actor) {
  return withTransaction(async (client) => {
    const { rows: cur } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [id]);
    const u = cur[0];
    if (!u) throw new AppError('User not found', 404, 'NOT_FOUND');
    const newRole = role ?? u.role;
    const newActive = active ?? u.active;
    if (id === actor.id && (newRole !== u.role || newActive !== u.active)) {
      throw new AppError('You cannot change your own role or switch off your own account', 400, 'SELF_CHANGE');
    }
    const losesAdmin = u.role === 'admin' && u.active && (newRole !== 'admin' || !newActive);
    if (losesAdmin && (await activeAdminCount(client)) <= 1) {
      throw new AppError('There must always be at least one active admin', 400, 'LAST_ADMIN');
    }
    const { rows } = await client.query(
      `UPDATE users SET role = $2, active = $3, name = $4 WHERE id = $1 RETURNING ${PUBLIC}`,
      [id, newRole, newActive, name ?? u.name],
    );
    if (newRole !== u.role) {
      await recordAudit(client, { user: actor, action: 'user.role_changed', entityType: 'user', entityId: id, details: { email: u.email, from: u.role, to: newRole } });
    }
    if (newActive !== u.active) {
      await recordAudit(client, { user: actor, action: newActive ? 'user.activated' : 'user.deactivated', entityType: 'user', entityId: id, details: { email: u.email } });
    }
    return rows[0];
  });
}

export async function resetPassword(id, password, actor) {
  return withTransaction(async (client) => {
    const { rows } = await client.query('UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING email', [id, hashPassword(password)]);
    if (!rows[0]) throw new AppError('User not found', 404, 'NOT_FOUND');
    await recordAudit(client, { user: actor, action: 'user.password_reset', entityType: 'user', entityId: id, details: { email: rows[0].email } });
    return { ok: true };
  });
}

// ---- API keys: the secret goes in once and is never shown again ----
const KEY_PUBLIC = 'id, name, service, last4, created_by AS "createdBy", created_at AS "createdAt", revoked_at AS "revokedAt"';

export async function listApiKeys() {
  const { rows } = await query(`SELECT ${KEY_PUBLIC} FROM api_keys ORDER BY created_at DESC`);
  return rows;
}

export async function createApiKey({ name, service, secret }, actor) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO api_keys (name, service, key_enc, last4, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING ${KEY_PUBLIC}`,
      [name, service, encryptSecret(secret), secret.slice(-4), actor.email],
    );
    await recordAudit(client, { user: actor, action: 'apikey.created', entityType: 'api_key', entityId: rows[0].id, details: { name, service } });
    return rows[0];
  });
}

export async function revokeApiKey(id, actor) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING ${KEY_PUBLIC}`,
      [id],
    );
    if (!rows[0]) throw new AppError('Key not found or already revoked', 404, 'NOT_FOUND');
    await recordAudit(client, { user: actor, action: 'apikey.revoked', entityType: 'api_key', entityId: id, details: { name: rows[0].name, service: rows[0].service } });
    return rows[0];
  });
}

// For server code only (tools that call outside services). Never sent to the browser.
export async function getServiceKey(service) {
  const { rows } = await query(
    'SELECT key_enc FROM api_keys WHERE service = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1',
    [service],
  );
  return rows[0] ? decryptSecret(rows[0].key_enc) : null;
}