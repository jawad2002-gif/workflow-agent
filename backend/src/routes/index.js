import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import customersRouter from './customers.routes.js';
import ordersRouter from './orders.routes.js';
import ticketsRouter from './tickets.routes.js';
import agentRouter from './agent.routes.js';
import approvalsRouter from './approvals.routes.js';
import statsRouter from './stats.routes.js';
import authRouter from './auth.routes.js';
import auditRouter from './audit.routes.js';
import analyticsRoutes from './analytics.routes.js';

const router = Router();

// Public
router.use('/auth', authRouter);

// Everything below requires a valid token
router.use(requireAuth);
router.use('/customers', customersRouter);
router.use('/orders', ordersRouter);
router.use('/tickets', ticketsRouter);
router.use('/agent', agentRouter);
router.use('/approvals', approvalsRouter);
router.use('/stats', statsRouter);
router.use('/audit', auditRouter);
router.use('/analytics', analyticsRoutes);

export default router;