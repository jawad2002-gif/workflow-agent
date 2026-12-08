import crypto from 'node:crypto';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { sendMail } from '../services/mail.service.js';

const uuid = z.string().uuid();

export const sendEmailTool = {
  name: 'send_email',
  description: 'Send a previously drafted email. Requires human approval before it runs.',
  requiresApproval: true,
  inputSchema: z.object({ emailId: uuid.describe('The id returned by draft_apology_email or draft_payment_reminder') }).strict(),

  // Runs BEFORE asking a human, so nobody approves something invalid.
  async precheck({ emailId }) {
    const { rows } = await query('SELECT status FROM email_outbox WHERE id = $1', [emailId]);
    if (rows.length === 0) throw new AppError('Email draft not found', 404, 'EMAIL_NOT_FOUND');
    if (rows[0].status !== 'draft') {
      throw new AppError('This email was already sent', 409, 'EMAIL_ALREADY_SENT');
    }
  },

  // Text shown on the approval screen.
  async describe({ emailId }) {
    const { rows } = await query('SELECT to_email, subject FROM email_outbox WHERE id = $1', [emailId]);
    return `Send email "${rows[0].subject}" to ${rows[0].to_email}`;
  },

  async execute({ emailId }) {
    const { rows: draft } = await query(
      "SELECT to_email, subject, body FROM email_outbox WHERE id = $1 AND status = 'draft'",
      [emailId],
    );
    if (draft.length === 0) throw new AppError('Email is not a pending draft', 409, 'EMAIL_ALREADY_SENT');
    // Send first. If the provider refuses, the draft stays a draft and the error is shown to the reviewer.
    // The idempotency key means a retry can never deliver the same email twice.
    const sent = await sendMail({ to: draft[0].to_email, subject: draft[0].subject, text: draft[0].body, idempotencyKey: `outbox-${emailId}` });
    const { rows } = await query(
      `UPDATE email_outbox SET status = 'sent', sent_at = now(), provider = $2, provider_id = $3
        WHERE id = $1 AND status = 'draft'
        RETURNING id, to_email AS "to", subject, sent_at AS "sentAt"`,
      [emailId, sent.provider, sent.id],
    );
    if (rows.length === 0) throw new AppError('Email is not a pending draft', 409, 'EMAIL_ALREADY_SENT');
    logger.info({ to: rows[0].to, provider: sent.provider }, 'Email marked as sent');
    return { ...rows[0], delivery: sent.provider === 'simulated' ? 'simulated' : 'delivered', provider: sent.provider, providerId: sent.id };
  },
};

export const issueDiscountTool = {
  name: 'issue_discount',
  description:
    'Issue a discount code to a VIP customer (max 20%, valid 30 days). Requires human approval before it runs.',
  requiresApproval: true,
  inputSchema: z
    .object({
      customerId: uuid.describe('The VIP customer id'),
      percent: z.number().int().min(1).max(20).describe('Discount percentage (1-20)'),
      reason: z.string().trim().min(3).max(200).describe('Why this discount is issued'),
    })
    .strict(),

  async precheck({ customerId }) {
    const { rows } = await query('SELECT tier FROM customers WHERE id = $1', [customerId]);
    if (rows.length === 0) throw new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
    if (rows[0].tier !== 'vip') {
      throw new AppError('Discounts can only be issued to VIP customers', 409, 'NOT_VIP');
    }
  },

  async describe({ customerId, percent }) {
    const { rows } = await query('SELECT name, email FROM customers WHERE id = $1', [customerId]);
    return `Issue a ${percent}% discount code to ${rows[0].name} (${rows[0].email})`;
  },

  async execute({ customerId, percent, reason }, { runId }) {
    const code = `SORRY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const { rows } = await query(
      `INSERT INTO discount_codes (run_id, customer_id, code, percent, reason, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '30 days')
       RETURNING id, code, percent, expires_at AS "expiresAt"`,
      [runId ?? null, customerId, code, percent, reason],
    );
    return rows[0];
  },
};
