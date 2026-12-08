import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { listComments, addComment, deleteComment } from '../services/comments.service.js';
import { listPeople } from '../services/mentions.js';

const router = Router();
const post = requirePermission('run.start'); // viewers can read comments but not write them
const target = z.object({ entityType: z.enum(['run', 'task']), entityId: z.string().uuid() });

// People who can be @mentioned or assigned (for the pickers).
router.get('/people', post, asyncHandler(async (_req, res) => res.json({ data: await listPeople() })));

router.get('/comments', asyncHandler(async (req, res) => {
  const t = target.parse(req.query);
  res.json({ data: await listComments(t.entityType, t.entityId) });
}));

router.post('/comments', post, asyncHandler(async (req, res) => {
  const b = target.extend({ body: z.string().trim().min(1).max(1000) }).strict().parse(req.body);
  res.status(201).json({ data: await addComment(b.entityType, b.entityId, b.body, req.user) });
}));

router.delete('/comments/:id', post, asyncHandler(async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  res.json({ data: await deleteComment(id, req.user) });
}));

export default router;