import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.service.js';
import { TEMPLATES } from '../workflows/templates.js';
import { CATALOG } from '../workflows/graph.js';
import * as svc from '../services/workflows.service.js';

// Read: everyone. Design (create/edit/delete): admin and manager. Run: admin, manager, reviewer.
const router = Router();
const idParam = z.object({ id: z.string().uuid() });
const graph = z.object({ nodes: z.array(z.any()), edges: z.array(z.any()) });
const createBody = z.object({ name: z.string().trim().min(2).max(80), description: z.string().trim().max(300).optional(), graph }).strict();
const updateBody = z.object({ name: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(300).optional(), graph: graph.optional() }).strict();
const previewBody = z.object({ name: z.string().max(80).optional(), graph }).strict();

router.get('/', asyncHandler(async (req, res) => res.json({ data: await svc.listWorkflows() })));
router.get('/templates', (req, res) => res.json({ data: TEMPLATES }));
router.get('/catalog', (req, res) => res.json({ data: Object.fromEntries(Object.entries(CATALOG).map(([k, v]) => [k, { group: v.group, outs: v.outs, defaults: v.defaults ?? {} }])) }));
router.post('/preview', asyncHandler(async (req, res) => {
  const b = previewBody.parse(req.body);
  res.json({ data: svc.previewGraph(b.graph, b.name) });
}));
router.get('/:id', asyncHandler(async (req, res) => res.json({ data: await svc.getWorkflow(idParam.parse(req.params).id) })));

router.post('/', requirePermission('workflow.design'), asyncHandler(async (req, res) => {
  const w = await svc.createWorkflow(createBody.parse(req.body), req.user);
  await recordAudit(null, { user: req.user, action: 'workflow.created', entityType: 'workflow', entityId: w.id, details: { name: w.name } });
  res.status(201).json({ data: w });
}));

router.put('/:id', requirePermission('workflow.design'), asyncHandler(async (req, res) => {
  const { id } = idParam.parse(req.params);
  const w = await svc.updateWorkflow(id, updateBody.parse(req.body), req.user);
  await recordAudit(null, { user: req.user, action: 'workflow.updated', entityType: 'workflow', entityId: id, details: { name: w.name, version: w.version } });
  res.json({ data: w });
}));

router.delete('/:id', requirePermission('workflow.design'), asyncHandler(async (req, res) => {
  const { id } = idParam.parse(req.params);
  const w = await svc.deleteWorkflow(id);
  await recordAudit(null, { user: req.user, action: 'workflow.deleted', entityType: 'workflow', entityId: id, details: { name: w.name } });
  res.json({ data: { id } });
}));

router.post('/:id/run', requirePermission('workflow.run'), asyncHandler(async (req, res) => {
  const { id } = idParam.parse(req.params);
  const out = await svc.runWorkflow(id, req.user);
  await recordAudit(null, { user: req.user, action: 'workflow.run', entityType: 'workflow', entityId: id, details: { runId: out.run.id, version: out.workflow.version } });
  res.status(202).json({ data: out });
}));

export default router;