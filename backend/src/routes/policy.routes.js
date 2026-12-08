import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { listRules, updateRule } from '../agent/routing.js';
import { recordAudit } from '../services/audit.service.js';

// Approval rules per risk level. Everyone signed in can read them; only admins change them.
const router = Router();

const levelParam = z.object({ level: z.enum(['low', 'medium', 'high', 'critical']) });
const ruleBody = z
  .object({
    autoApprove: z.boolean().optional(),
    approvalsNeeded: z.number().int().min(1).max(5).optional(),
    minRole: z.enum(['reviewer', 'manager', 'admin']).optional(),
    needsManager: z.boolean().optional(),
  })
  .strict();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ data: await listRules() });
  }),
);

router.put(
  '/:level',
  requirePermission('policy.edit'),
  asyncHandler(async (req, res) => {
    const { level } = levelParam.parse(req.params);
    const changes = ruleBody.parse(req.body ?? {});
    const { before, after } = await updateRule(level, changes, req.user);
    await recordAudit(null, {
      user: req.user,
      action: 'policy.updated',
      entityType: 'policy',
      entityId: level,
      details: { before, after: { autoApprove: after.autoApprove, approvalsNeeded: after.approvalsNeeded, minRole: after.minRole, needsManager: after.needsManager } },
    });
    res.json({ data: after });
  }),
);

export default router;
