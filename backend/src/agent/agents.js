import { publish } from '../live/bus.js';
import { query } from '../db/pool.js';
import { logger } from '../utils/logger.js';

// The six agents. Each has one job; tools belong to exactly one agent.
export const AGENTS = {
  planner: { tools: [] },
  research: {
    tools: [
      'find_customers',
      'get_customer_profile',
      'get_customer_orders',
      'get_delayed_orders',
      'get_unpaid_orders',
      'check_payment_status',
      'search_knowledge',
      'recall_memory',
      'check_inventory',
      'query_records',
      'generate_report',
      'call_integration',
    ],
  },
  analysis: { tools: [] },
  execution: { tools: ['draft_apology_email', 'draft_payment_reminder', 'send_email', 'issue_discount', 'create_task', 'send_to_system'] },
  risk: { tools: [] },
  reviewer: { tools: [] },
};

export const AGENT_ORDER = ['planner', 'research', 'analysis', 'execution', 'risk', 'reviewer'];

const OWNER = new Map();
for (const [agent, def] of Object.entries(AGENTS)) for (const t of def.tools) OWNER.set(t, agent);

/** Which agent a tool belongs to (null for unknown tools). */
export const agentForTool = (toolName) => OWNER.get(toolName) ?? null;

/**
 * Adds an entry to the run's agent timeline. Never throws: the timeline must not break a run.
 * `event` is a short key (e.g. "plan.created"); the screen turns it into text in English or Arabic.
 */
export async function recordEvent(runId, agent, event, details = {}, db = null) {
  try {
    await (db ?? { query }).query(
      'INSERT INTO agent_events (run_id, agent, event, details) VALUES ($1, $2, $3, $4)',
      [runId, agent, event, JSON.stringify(details)],
    );
    publish({ type: 'run', runId, event });
  } catch (err) {
    logger.error({ err, runId, event }, 'Could not record agent event');
  }
}