import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getAnalytics } from '../services/analytics.service.js';

const router = Router();
const querySchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ data: await getAnalytics(querySchema.parse(req.query)) });
  }),
);

export default router;
