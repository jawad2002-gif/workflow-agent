import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getToolStats, getOverview } from '../services/trace.service.js';

const router = Router();

router.get(
  '/tools',
  asyncHandler(async (_req, res) => {
    res.json({ data: await getToolStats() });
  }),
);

router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    res.json({ data: await getOverview() });
  }),
);

export default router;
