import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.service.js';
import { listReports, runReport, invoiceFor } from '../services/reports.service.js';
import { toCsv, toXlsx } from '../services/export.service.js';
import { listProducts, adjustStock, listTasks, createTask, updateTask } from '../services/ops.service.js';
import { listIntegrations, addIntegration, setIntegrationEnabled, setIntegrationWrite, deleteIntegration, callIntegration, listDeliveries } from '../services/integrations.service.js';

const router = Router();
const id = z.object({ id: z.string().uuid() });
const ops = requirePermission('ops.manage');
const keys = requirePermission('apikeys.manage');
const format = z.object({ format: z.enum(['json', 'csv', 'xlsx']).default('json') });

async function send(req, res, report) {
  const { format: f } = format.parse(req.query);
  if (f === 'json') return res.json({ data: { ...report, columns: report.columns.map((c) => c.label), keys: report.columns.map((c) => c.key) } });
  await recordAudit(null, { user: req.user, action: 'ops.report_exported', entityType: 'report', details: { report: report.name, format: f, rows: report.rows.length } });
  const file = `${report.name}.${f}`.replace(/[^A-Za-z0-9._-]/g, '_');
  res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  if (f === 'csv') {
    res.type('text/csv; charset=utf-8').send(toCsv(report.columns, report.rows));
  } else {
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(toXlsx(report.columns, report.rows, report.title));
  }
}

// ---- Reports (everyone who is signed in can read and export) ----
router.get('/reports', asyncHandler(async (_req, res) => res.json({ data: listReports() })));
router.get('/reports/invoice/:id', asyncHandler(async (req, res) => send(req, res, await invoiceFor(id.parse(req.params).id))));
router.get('/reports/:name', asyncHandler(async (req, res) => send(req, res, await runReport(req.params.name))));

// ---- Inventory ----
router.get('/inventory', asyncHandler(async (req, res) => {
  const q = z.object({ low: z.enum(['1', '0']).default('0'), search: z.string().max(60).default('') }).parse(req.query);
  res.json({ data: await listProducts({ lowOnly: q.low === '1', search: q.search }) });
}));
router.patch('/inventory/:id', ops, asyncHandler(async (req, res) => {
  const body = z.object({ stock: z.number().int().min(0).max(1_000_000).optional(), reorderLevel: z.number().int().min(0).max(1_000_000).optional() })
    .strict().refine((b) => b.stock !== undefined || b.reorderLevel !== undefined, 'Nothing to change').parse(req.body);
  res.json({ data: await adjustStock(id.parse(req.params).id, body, req.user) });
}));

// ---- Tasks ----
router.get('/tasks', asyncHandler(async (req, res) => {
  const q = z.object({ status: z.enum(['open', 'done']).optional(), assigned: z.enum(['me']).optional() }).parse(req.query);
  res.json({ data: await listTasks({ status: q.status, assignedTo: q.assigned === 'me' ? req.user.id : undefined }) });
}));
router.post('/tasks', ops, asyncHandler(async (req, res) => {
  const body = z.object({
    title: z.string().trim().min(3).max(140), details: z.string().trim().max(1000).optional(),
    priority: z.enum(['low', 'normal', 'high']).default('normal'), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    assigneeId: z.string().uuid().optional(),
  }).strict().parse(req.body);
  res.status(201).json({ data: await createTask(body, { user: req.user }) });
}));
router.patch('/tasks/:id', ops, asyncHandler(async (req, res) => {
  const body = z.object({ status: z.enum(['open', 'done']).optional(), assigneeId: z.string().uuid().nullable().optional() })
    .strict().refine((b) => b.status !== undefined || b.assigneeId !== undefined, 'Nothing to change').parse(req.body);
  res.json({ data: await updateTask(id.parse(req.params).id, body, req.user) });
}));

// ---- Integrations (read for everyone, change for admins) ----
router.get('/integrations', asyncHandler(async (_req, res) => res.json({ data: await listIntegrations() })));
router.post('/integrations', keys, asyncHandler(async (req, res) => {
  const body = z.object({
    name: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, 'Use 2-40 lowercase letters, digits, - or _'),
    baseUrl: z.string().trim().max(300), service: z.string().trim().min(1).max(40).optional(),
    headerName: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9-]{0,39}$/).default('Authorization'),
  }).strict().parse(req.body);
  res.status(201).json({ data: await addIntegration(body, req.user) });
}));
router.patch('/integrations/:id', keys, asyncHandler(async (req, res) => {
  const body = z.object({ enabled: z.boolean().optional(), allowWrite: z.boolean().optional() }).strict()
    .refine((b) => b.enabled !== undefined || b.allowWrite !== undefined, 'Nothing to change').parse(req.body);
  const { id: integrationId } = id.parse(req.params);
  let row;
  if (body.enabled !== undefined) row = await setIntegrationEnabled(integrationId, body.enabled, req.user);
  if (body.allowWrite !== undefined) row = await setIntegrationWrite(integrationId, body.allowWrite, req.user);
  res.json({ data: row });
}));
router.get('/integrations/deliveries', asyncHandler(async (_req, res) => res.json({ data: await listDeliveries() })));
router.delete('/integrations/:id', keys, asyncHandler(async (req, res) => res.json({ data: await deleteIntegration(id.parse(req.params).id, req.user) })));
router.post('/integrations/test', keys, asyncHandler(async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(60), path: z.string().trim().max(200).default('/') }).strict().parse(req.body);
  const r = await callIntegration(body);
  res.json({ data: { status: r.status, preview: JSON.stringify(r.data).slice(0, 600) } });
}));

export default router;