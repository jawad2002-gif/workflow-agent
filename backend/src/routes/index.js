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
import policyRouter from './policy.routes.js';
import workflowsRouter from './workflows.routes.js';
import accessRouter from './access.routes.js';
import knowledgeRouter from './knowledge.routes.js';
import opsRouter from './ops.routes.js';
import notificationsRouter from './notifications.routes.js';
import liveRouter from './live.routes.js';
import collabRouter from './collab.routes.js';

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
router.use('/policy', policyRouter);
router.use('/workflows', workflowsRouter);
router.use('/access', accessRouter);
router.use('/knowledge', knowledgeRouter);
router.use('/ops', opsRouter);
router.use('/notifications', notificationsRouter);
router.use('/live', liveRouter);
router.use('/collab', collabRouter);
router.use('/stats', statsRouter);
router.use('/audit', auditRouter);
router.use('/analytics', analyticsRoutes);

export default router;