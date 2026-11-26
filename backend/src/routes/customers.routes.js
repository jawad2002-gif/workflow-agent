import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { paginationSchema } from '../utils/pagination.js';
import { listCustomers, getCustomerById } from '../services/customers.service.js';
import { getCustomerOverview } from '../services/customerOverview.service.js';

const router = Router();

const listQuery = paginationSchema.extend({
  tier: z.enum(['standard', 'vip']).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});
const idParam = z.object({ id: z.string().uuid() });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listCustomers(listQuery.parse(req.query)));
  }),
);

// Everything about one customer: orders with payment status, emails, tickets, discounts.
router.get(
  '/:id/overview',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getCustomerOverview(id) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getCustomerById(id) });
  }),
);

export default router;
