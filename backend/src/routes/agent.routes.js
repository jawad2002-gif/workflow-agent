import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { paginationSchema } from '../utils/pagination.js';
import { logger } from '../utils/logger.js';
import { requirePermission } from '../middleware/auth.js';
import { createRun, continueRun } from '../agent/agent.js';
import { listRuns, getRun } from '../services/runs.service.js';
import { getRunTrace } from '../services/trace.service.js';
import { listHistory, getRunHistory } from '../services/history.service.js';
import { recordAudit } from '../services/audit.service.js';

const router = Router();

const idParam = z.object({ id: z.string().uuid() });
const createBody = z.object({ prompt: z.string().trim().min(5).max(2000) });

// Starts a run and returns immediately. The agent keeps working in the background.
router.post(
  '/runs',
  requirePermission('run.start'),
  asyncHandler(async (req, res) => {
    const { prompt } = createBody.parse(req.body);
    const run = await createRun(prompt, { startedBy: req.user.email });
    await recordAudit(null, {
      user: req.user,
      action: 'run.created',
      entityType: 'run',
      entityId: run.id,
      details: { prompt },
    });
    continueRun(run.id).catch((err) => logger.error({ err, runId: run.id }, 'Background run crashed'));
    res.status(202).json({ data: run });
  }),
);

router.get(
  '/runs',
  asyncHandler(async (req, res) => {
    res.json(await listRuns(paginationSchema.parse(req.query)));
  }),
);

router.get(
  '/runs/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getRun(id) });
  }),
);

router.get(
  '/runs/:id/trace',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getRunTrace(id) });
  }),
);

// History: every run with who started it, and the full timeline of one run. Everyone signed in can read it.
const historyQuery = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['running', 'awaiting_approval', 'completed', 'failed', 'rejected']).optional(),
  workflowId: z.string().uuid().optional(),
});
router.get(
  '/history',
  asyncHandler(async (req, res) => {
    res.json(await listHistory(historyQuery.parse(req.query)));
  }),
);
router.get(
  '/history/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getRunHistory(id) });
  }),
);

export default router;