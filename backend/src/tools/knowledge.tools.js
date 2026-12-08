import { z } from 'zod';
import { searchKnowledge, searchMemories } from '../services/knowledge.service.js';

export const searchKnowledgeTool = {
  name: 'search_knowledge',
  description:
    'Search the company knowledge base (policies, procedures, guides, uploaded documents and CSV files). ' +
    'Returns the best matching passages with the document title and a score. Use it for questions about how the company ' +
    'works or what a rule says, and name the document title when you answer. It only reads data.',
  requiresApproval: false,
  inputSchema: z
    .object({
      query: z.string().trim().min(2).max(300).describe('What to look for, in plain words'),
      limit: z.number().int().min(1).max(8).default(4).describe('How many passages to return'),
    })
    .strict(),
  async execute({ query, limit }) {
    const results = await searchKnowledge(query, limit);
    return {
      total: results.length,
      results: results.map((r) => ({ document: r.title, piece: r.piece, score: r.score, text: r.text })),
      note: results.length ? undefined : 'Nothing in the knowledge base matches this question.',
    };
  },
};

export const recallMemoryTool = {
  name: 'recall_memory',
  description:
    'Look up long-term memory: summaries of earlier runs and notes people saved. Use it to see what was done or decided ' +
    'before about a customer, an order or a topic. It only reads data.',
  requiresApproval: false,
  inputSchema: z
    .object({
      query: z.string().trim().min(2).max(300).describe('What to remember, in plain words'),
      limit: z.number().int().min(1).max(8).default(4).describe('How many memories to return'),
    })
    .strict(),
  async execute({ query, limit }) {
    const results = await searchMemories(query, limit);
    return {
      total: results.length,
      memories: results.map((m) => ({ kind: m.kind, savedAt: m.createdAt, score: m.score, text: m.text })),
      note: results.length ? undefined : 'No memory matches this.',
    };
  },
};