import { verifyToken } from '../services/auth.service.js';

function deny(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return deny(res, 401, 'UNAUTHENTICATED', 'Login required');
  try {
    const p = verifyToken(token);
    req.user = { id: p.sub, email: p.email, name: p.name, role: p.role };
    next();
  } catch {
    return deny(res, 401, 'UNAUTHENTICATED', 'Invalid or expired token');
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return deny(res, 401, 'UNAUTHENTICATED', 'Login required');
    if (!roles.includes(req.user.role)) {
      return deny(res, 403, 'FORBIDDEN', `Requires role: ${roles.join(' or ')}`);
    }
    next();
  };
}