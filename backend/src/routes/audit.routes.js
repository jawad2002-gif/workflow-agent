import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requireRole } from '../middleware/auth.js';
import { listAudit } from '../services/audit.service.js';

const router = Router();
const querySchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

router.get(
  '/',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { limit } = querySchema.parse(req.query);
    res.json({ data: await listAudit({ limit }) });
  }),
);

export default router;