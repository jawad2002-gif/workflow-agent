import 'dotenv/config';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import { permissionsOf } from '../access/permissions.js';

const SECRET =
  process.env.JWT_SECRET ||
  (process.env.NODE_ENV === 'production' ? null : 'dev-only-secret-change-me-please-32chars');
if (!SECRET) throw new Error('JWT_SECRET is required in production');

const TOKEN_TTL = '8h';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role },
    SECRET,
    { expiresIn: TOKEN_TTL },
  );
}

export function verifyToken(token) {
  return jwt.verify(token, SECRET);
}

export async function login(email, password) {
  const { rows } = await pool.query(
    'SELECT id, email, name, role, password_hash, active FROM users WHERE email = $1',
    [email.toLowerCase()],
  );
  const user = rows[0];
  // Same answer for "no such user" and "wrong password".
  if (!user || !verifyPassword(password, user.password_hash)) return null;
  if (!user.active) return null;
  const { password_hash, active, ...safe } = user;
  return { token: signToken(safe), user: { ...safe, permissions: permissionsOf(safe.role) } };
}