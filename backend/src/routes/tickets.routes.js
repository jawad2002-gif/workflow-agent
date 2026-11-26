import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { paginationSchema } from '../utils/pagination.js';
import {
  listTickets,
  getTicketById,
  createTicket,
  updateTicket,
} from '../services/tickets.service.js';

const router = Router();

const STATUSES = ['open', 'pending', 'resolved'];
const PRIORITIES = ['low', 'normal', 'high'];

const listQuery = paginationSchema.extend({
  status: z.enum(STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  customerId: z.string().uuid().optional(),
});
const idParam = z.object({ id: z.string().uuid() });
const createBody = z.object({
  customerId: z.string().uuid(),
  subject: z.string().trim().min(3).max(200),
  priority: z.enum(PRIORITIES).default('normal'),
});
const updateBody = z
  .object({
    status: z.enum(STATUSES).optional(),
    priority: z.enum(PRIORITIES).optional(),
  })
  .refine((b) => b.status || b.priority, { message: 'Provide status or priority' });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listTickets(listQuery.parse(req.query)));
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getTicketById(id) });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = createBody.parse(req.body);
    res.status(201).json({ data: await createTicket(body) });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = updateBody.parse(req.body);
    res.json({ data: await updateTicket(id, body) });
  }),
);

export default router;
