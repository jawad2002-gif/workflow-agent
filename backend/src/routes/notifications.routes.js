import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { getPrefs, setPrefs, listLog } from '../services/notifications.service.js';
import { mailStatus, sendMail } from '../services/mail.service.js';
import { recordAudit } from '../services/audit.service.js';

const router = Router();
const admin = requirePermission('apikeys.manage');

router.get('/prefs', asyncHandler(async (req, res) => res.json({ data: await getPrefs(req.user.id) })));
router.put('/prefs', asyncHandler(async (req, res) => {
  const body = z.object({
    notifyEmail: z.boolean().optional(),
    events: z.object({ approval_pending: z.boolean(), approval_assigned: z.boolean(), task_assigned: z.boolean(), mention: z.boolean() }).partial().strict().optional(),
  }).strict().refine((b) => b.notifyEmail !== undefined || b.events, 'Nothing to change').parse(req.body);
  res.json({ data: await setPrefs(req.user.id, body) });
}));

// Everyone sees their own notifications; admins see everybody's.
router.get('/log', asyncHandler(async (req, res) => {
  const isAdmin = req.user.permissions?.includes('apikeys.manage');
  res.json({ data: await listLog({ userId: isAdmin ? null : req.user.id, limit: 50 }) });
}));

router.get('/status', admin, asyncHandler(async (_req, res) => res.json({ data: await mailStatus() })));

// Sends one test email to the signed-in admin, to check the email setup.
router.post('/test', admin, asyncHandler(async (req, res) => {
  const r = await sendMail({
    to: req.user.email,
    subject: 'Workflow Agent test email',
    text: 'If you can read this, email sending works.',
  });
  await recordAudit(null, { user: req.user, action: 'notify.test_email', entityType: 'user', entityId: req.user.id, details: { provider: r.provider } });
  res.json({ data: { provider: r.provider, id: r.id, to: req.user.email } });
}));

export default router;