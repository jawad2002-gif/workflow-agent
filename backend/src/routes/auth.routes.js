import 'dotenv/config';
import { Router } from 'express';
import { z } from 'zod';
import { login, signToken } from '../services/auth.service.js';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { permissionsOf } from '../access/permissions.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
}).strict();

router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Email and password are required' },
      });
    }
    const result = await login(parsed.data.email, parsed.data.password);
    if (!result) {
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email or password' },
      });
    }
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

// One-click guest access for the public demo. It always signs in as the read-only
// viewer account: a guest can look around but cannot start runs or decide approvals.
// Turn it off with DEMO_LOGIN=off.
const GUEST_EMAIL = 'viewer@example.com';

router.post('/demo', async (_req, res, next) => {
  try {
    if (process.env.DEMO_LOGIN === 'off') {
      return res.status(403).json({
        error: { code: 'DEMO_DISABLED', message: 'Guest demo access is turned off' },
      });
    }
    const { rows } = await pool.query(
      'SELECT id, email, name, role FROM users WHERE email = $1 AND role = $2 AND active',
      [GUEST_EMAIL, 'viewer'],
    );
    if (rows.length === 0) {
      return res.status(503).json({
        error: { code: 'DEMO_UNAVAILABLE', message: 'The demo account is not set up yet' },
      });
    }
    res.json({ data: { token: signToken(rows[0]), user: { ...rows[0], permissions: permissionsOf(rows[0].role) } } });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ data: req.user });
});

export default router;
