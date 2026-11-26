import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { paginationSchema } from '../utils/pagination.js';
import { listOrders, getOrderById, updateOrderStatus } from '../services/orders.service.js';

const router = Router();

const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['paid', 'pending', 'failed', 'refunded'];

const listQuery = paginationSchema.extend({
  status: z.enum(ORDER_STATUSES).optional(),
  customerId: z.string().uuid().optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  olderThanHours: z.coerce.number().int().min(1).max(8760).optional(),
});
const delayedQuery = paginationSchema.extend({
  hours: z.coerce.number().int().min(1).max(8760).default(48),
});
const idParam = z.object({ id: z.string().uuid() });
const statusBody = z.object({ status: z.enum(ORDER_STATUSES) });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listOrders(listQuery.parse(req.query)));
  }),
);

// Must be defined before '/:id'
router.get(
  '/delayed',
  asyncHandler(async (req, res) => {
    const { hours, ...paging } = delayedQuery.parse(req.query);
    res.json(
      await listOrders({ ...paging, olderThanHours: hours, delayedOnly: true, sort: 'oldest' }),
    );
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ data: await getOrderById(id) });
  }),
);

router.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { status } = statusBody.parse(req.body);
    res.json({ data: await updateOrderStatus(id, status) });
  }),
);

export default router;
