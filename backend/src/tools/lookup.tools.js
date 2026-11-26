import { z } from 'zod';
import { listCustomers } from '../services/customers.service.js';

export const findCustomersTool = {
  name: 'find_customers',
  description:
    'Search customers by name or email (partial match). Returns up to 10 matches with id, name, email and tier. ' +
    'Use this first when you only know a customer name, then call get_customer_profile with the id.',
  requiresApproval: false,
  inputSchema: z
    .object({
      search: z.string().trim().min(2).max(100).describe('Part of the customer name or email'),
      limit: z.number().int().min(1).max(10).default(5),
    })
    .strict(),
  async execute({ search, limit }) {
    const res = await listCustomers({ page: 1, limit, search });
    const rows = res.data ?? [];
    return {
      total: res.pagination?.total ?? rows.length,
      customers: rows.map((c) => ({ id: c.id, name: c.name, email: c.email, tier: c.tier })),
    };
  },
};