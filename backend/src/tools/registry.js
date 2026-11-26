import { z } from 'zod';
import {
  getDelayedOrdersTool,
  checkPaymentStatusTool,
  getCustomerProfileTool,
  draftApologyEmailTool,
} from './safe.tools.js';
import { sendEmailTool, issueDiscountTool } from './sensitive.tools.js';
import { findCustomersTool } from './lookup.tools.js';
import { getCustomerOrdersTool, draftPaymentReminderTool } from './billing.tools.js';
import { getUnpaidOrdersTool } from './reports.tools.js';

const tools = [
  getDelayedOrdersTool,
  checkPaymentStatusTool,
  getCustomerProfileTool,
  findCustomersTool,
  getCustomerOrdersTool,
  draftApologyEmailTool,
  draftPaymentReminderTool,
  getUnpaidOrdersTool,
  sendEmailTool,
  issueDiscountTool,
];

const byName = new Map(tools.map((t) => [t.name, t]));

export const getTool = (name) => byName.get(name);

export const listTools = () => tools;

// Tool definitions in the format the Claude API expects (used in Step 5).
export function toolSchemasForLLM() {
  return tools.map((t) => {
    // eslint-disable-next-line no-unused-vars
    const { $schema, ...input_schema } = z.toJSONSchema(t.inputSchema, { io: 'input' });
    return { name: t.name, description: t.description, input_schema };
  });
}