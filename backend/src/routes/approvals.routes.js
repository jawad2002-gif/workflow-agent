import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { paginationSchema } from '../utils/pagination.js';
import { logger } from '../utils/logger.js';
import { requireRole } from '../middleware/auth.js';
import { continueRun } from '../agent/agent.js';
import { listApprovals, decideApproval } from '../services/approvals.service.js';

const router = Router();

const idParam = z.object({ id: z.string().uuid() });
const listQuery = paginationSchema.extend({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  runId: z.string().uuid().optional(),
});
// The reason is optional here; the screen will require it when rejecting.
const decisionBody = z.object({ reason: z.string().trim().max(500).optional() });

const canDecide = requireRole('admin', 'reviewer');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listApprovals(listQuery.parse(req.query)));
  }),
);

async function decide(req, res, decision) {
  const { id } = idParam.parse(req.params);
  const { reason } = decisionBody.parse(req.body ?? {});
  const result = await decideApproval(id, decision, req.user.email, req.user, reason || null);

  if (result.resumeRunId) {
    continueRun(result.resumeRunId).catch((err) =>
      logger.error({ err, runId: result.resumeRunId }, 'Resumed run crashed'),
    );
  }
  res.json({ data: { ...result, resumed: Boolean(result.resumeRunId) } });
}

router.post('/:id/approve', canDecide, asyncHandler((req, res) => decide(req, res, 'approved')));
router.post('/:id/reject', canDecide, asyncHandler((req, res) => decide(req, res, 'rejected')));

export default router;