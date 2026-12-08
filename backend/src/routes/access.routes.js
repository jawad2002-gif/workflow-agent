import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { ROLES, ROLE_PERMISSIONS, PERMISSIONS } from '../access/permissions.js';
import {
  listUsers, createUser, updateUser, resetPassword,
  listApiKeys, createApiKey, revokeApiKey,
} from '../services/access.service.js';

const router = Router();
const idParam = z.object({ id: z.string().uuid() });
const role = z.enum(ROLES);
const password = z.string().min(8).max(200);

// Everyone signed in may see what each role can do.
router.get('/roles', (_req, res) => res.json({ data: { roles: ROLES, permissions: PERMISSIONS, matrix: ROLE_PERMISSIONS } }));

router.get('/users', requirePermission('users.manage'), asyncHandler(async (_req, res) => {
  res.json({ data: await listUsers() });
}));

router.post('/users', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const body = z.object({ email: z.string().email().max(200), name: z.string().trim().min(1).max(100), role, password }).strict().parse(req.body);
  res.status(201).json({ data: await createUser(body, req.user) });
}));

router.patch('/users/:id', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = z.object({ role: role.optional(), active: z.boolean().optional(), name: z.string().trim().min(1).max(100).optional() }).strict().parse(req.body);
  res.json({ data: await updateUser(id, body, req.user) });
}));

router.post('/users/:id/password', requirePermission('users.manage'), asyncHandler(async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = z.object({ password }).strict().parse(req.body);
  res.json({ data: await resetPassword(id, body.password, req.user) });
}));

router.get('/api-keys', requirePermission('apikeys.manage'), asyncHandler(async (_req, res) => {
  res.json({ data: await listApiKeys() });
}));

router.post('/api-keys', requirePermission('apikeys.manage'), asyncHandler(async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(80), service: z.string().trim().min(1).max(40), secret: z.string().min(8).max(500) }).strict().parse(req.body);
  res.status(201).json({ data: await createApiKey(body, req.user) });
}));

router.delete('/api-keys/:id', requirePermission('apikeys.manage'), asyncHandler(async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ data: await revokeApiKey(id, req.user) });
}));

export default router;