import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { paginationSchema } from '../utils/pagination.js';
import { logger } from '../utils/logger.js';
import { requirePermission } from '../middleware/auth.js';
import { continueRun } from '../agent/agent.js';
import {
  listApprovals,
  decideApproval,
  getApprovalDetail,
  editApproval,
  askAgents,
  assignApproval,
  addComment,
  listAssignable,
} from '../services/approvals.service.js';

const router = Router();

const idParam = z.object({ id: z.string().uuid() });
const listQuery = paginationSchema.extend({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  runId: z.string().uuid().optional(),
  assigned: z.enum(['me']).optional(),
});
const editBody = z
  .object({
    subject: z.string().max(200).optional(),
    body: z.string().max(5000).optional(),
    percent: z.number().int().optional(),
    reason: z.string().max(200).optional(),
  })
  .strict();
const askBody = z.object({ question: z.string().trim().min(3).max(500) });
const assignBody = z.object({ userId: z.string().uuid().nullable(), note: z.string().trim().max(300).optional() });
const commentBody = z.object({ body: z.string().trim().min(1).max(1000) });
// The reason is optional here; the screen will require it when rejecting.
const decisionBody = z.object({ reason: z.string().trim().max(500).optional() });

const canDecide = requirePermission('approval.decide');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { assigned, ...q } = listQuery.parse(req.query);
    res.json(await listApprovals({ ...q, assignedTo: assigned === 'me' ? req.user.id : undefined }));
  }),
);

// Must come before '/:id'.
router.get(
  '/assignees',
  canDecide,
  asyncHandler(async (req, res) => {
    res.json({ data: await listAssignable() });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getApprovalDetail(id) });
  }),
);

router.patch(
  '/:id',
  canDecide,
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await editApproval(id, editBody.parse(req.body ?? {}), req.user) });
  }),
);

router.post(
  '/:id/ask',
  canDecide,
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { question } = askBody.parse(req.body ?? {});
    res.json({ data: await askAgents(id, question, req.user) });
  }),
);

router.post(
  '/:id/assign',
  canDecide,
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { userId, note } = assignBody.parse(req.body ?? {});
    res.json({ data: await assignApproval(id, userId, note, req.user) });
  }),
);

router.post(
  '/:id/comments',
  canDecide,
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { body } = commentBody.parse(req.body ?? {});
    res.status(201).json({ data: await addComment(id, body, req.user) });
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