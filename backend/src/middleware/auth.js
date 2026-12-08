import { verifyToken } from '../services/auth.service.js';
import { pool } from '../db/pool.js';
import { can, permissionsOf } from '../access/permissions.js';

function deny(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

// Checks the token, then looks the person up again so that a role change or a switched-off
// account takes effect on the very next request (not when the token expires).
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return deny(res, 401, 'UNAUTHENTICATED', 'Login required');
  let p;
  try {
    p = verifyToken(token);
  } catch {
    return deny(res, 401, 'UNAUTHENTICATED', 'Invalid or expired token');
  }
  try {
    const { rows } = await pool.query('SELECT id, email, name, role, active FROM users WHERE id = $1', [p.sub]);
    const u = rows[0];
    if (!u) return deny(res, 401, 'UNAUTHENTICATED', 'Account no longer exists');
    if (!u.active) return deny(res, 401, 'ACCOUNT_DISABLED', 'This account is turned off');
    req.user = { id: u.id, email: u.email, name: u.name, role: u.role, permissions: permissionsOf(u.role) };
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return deny(res, 401, 'UNAUTHENTICATED', 'Login required');
    if (!can(req.user.role, permission)) {
      return deny(res, 403, 'FORBIDDEN', `Requires permission: ${permission}`);
    }
    next();
  };
}

// Kept for older code; new code should use requirePermission.
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return deny(res, 401, 'UNAUTHENTICATED', 'Login required');
    if (!roles.includes(req.user.role)) {
      return deny(res, 403, 'FORBIDDEN', `Requires role: ${roles.join(' or ')}`);
    }
    next();
  };
}