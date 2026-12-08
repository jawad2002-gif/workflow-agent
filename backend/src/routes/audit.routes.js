import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { searchAudit, exportAuditCsv, recordAudit } from '../services/audit.service.js';

const router = Router();
const filters = z.object({
  q: z.string().trim().max(100).optional(),
  action: z.string().trim().max(60).optional(),
  user: z.string().trim().max(120).optional(),
  entityType: z.string().trim().max(40).optional(),
  entityId: z.string().trim().max(80).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const listQuery = filters.extend({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

router.get(
  '/',
  requirePermission('audit.read'),
  asyncHandler(async (req, res) => {
    res.json(await searchAudit(listQuery.parse(req.query)));
  }),
);

// Download the (filtered) audit log as a spreadsheet file. The download itself is recorded.
router.get(
  '/export.csv',
  requirePermission('audit.read'),
  asyncHandler(async (req, res) => {
    const f = filters.parse(req.query);
    const csv = await exportAuditCsv(f);
    await recordAudit(null, { user: req.user, action: 'audit.exported', entityType: 'audit', entityId: null, details: { filters: f } });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-log.csv"');
    res.send(csv);
  }),
);

export default router;