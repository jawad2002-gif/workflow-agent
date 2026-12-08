// Visual workflows: the node catalog, the safety checks on a diagram, and the compiler that
// turns a valid diagram into (1) a request for the agents and (2) a fixed plan with hard limits.
//
// Graph format: { nodes: [{ id, type, x, y, params }], edges: [{ id, from, fromPort, to }] }
// The limits are enforced by the orchestrator, not left to the AI: a workflow without a "Send"
// node cannot send anything, and a discount can never exceed the percent set on the diagram.
import { z } from 'zod';

const email = z.string().trim().email().max(200);

export const CATALOG = {
  trigger: { group: 'start', outs: ['out'], input: false, params: z.object({}).strict() },
  'find.delayed': { group: 'data', outs: ['out'], params: z.object({ hours: z.number().int().min(1).max(720) }).strict(), defaults: { hours: 48 } },
  'find.unpaid': { group: 'data', outs: ['out'], params: z.object({ vipOnly: z.boolean() }).strict(), defaults: { vipOnly: false } },
  'find.customer': { group: 'data', outs: ['out'], params: z.object({ email }).strict(), defaults: { email: '' } },
  'check.payment': { group: 'check', outs: ['out'], params: z.object({}).strict() },
  'branch.payment': { group: 'logic', outs: ['paid', 'unpaid'], params: z.object({}).strict() },
  'branch.vip': { group: 'logic', outs: ['vip', 'other'], params: z.object({}).strict() },
  'action.apology': { group: 'action', outs: ['out'], params: z.object({ discountPercent: z.number().int().min(0).max(20), note: z.string().max(200) }).strict(), defaults: { discountPercent: 0, note: '' } },
  'action.reminder': { group: 'action', outs: ['out'], params: z.object({ note: z.string().max(200) }).strict(), defaults: { note: '' } },
  approval: { group: 'human', outs: ['out'], params: z.object({}).strict() },
  'action.send': { group: 'action', outs: ['out'], params: z.object({}).strict() },
  end: { group: 'end', outs: [], params: z.object({}).strict() },
  // Controls: each may be used once, anywhere after the data source.
  variables: {
    group: 'control', outs: ['out'], defaults: { vars: [] },
    params: z.object({ vars: z.array(z.object({ name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,29}$/), value: z.string().max(200) }).strict()).max(10) }).strict(),
  },
  retry: { group: 'control', outs: ['out'], params: z.object({ attempts: z.number().int().min(2).max(5) }).strict(), defaults: { attempts: 3 } },
  timeout: { group: 'control', outs: ['out'], params: z.object({ seconds: z.number().int().min(10).max(600) }).strict(), defaults: { seconds: 120 } },
  // Parallel: both branches run at the same time and meet again at Join.
  parallel: { group: 'logic', outs: ['a', 'b'], params: z.object({}).strict() },
  join: { group: 'logic', outs: ['out'], params: z.object({}).strict() },
};
const ONCE = ['variables', 'retry', 'timeout'];
const TOKEN = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

// Replaces {{name}} with the value of the workflow variable. A value that is only a variable and
// looks like a number or true/false keeps that type, so {{hours}} can fill a number setting.
function fillVariables(params, vars, unknown) {
  const fill = (v) => {
    if (typeof v !== 'string') return v;
    const whole = v.trim().match(/^\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}$/);
    const text = v.replace(TOKEN, (m, name) => {
      if (!(name in vars)) { unknown.add(name); return m; }
      return vars[name];
    });
    if (whole && whole[1] in vars) {
      const val = vars[whole[1]];
      if (/^-?\d+$/.test(val)) return Number(val);
      if (val === 'true' || val === 'false') return val === 'true';
    }
    return text;
  };
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, fill(v)]));
}
const SOURCES = ['find.delayed', 'find.unpaid', 'find.customer'];

const graphShape = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        type: z.string().max(40),
        x: z.number().min(-5000).max(20000).default(0),
        y: z.number().min(-5000).max(20000).default(0),
        params: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .max(40),
  edges: z
    .array(z.object({ id: z.string().min(1).max(60), from: z.string().max(40), fromPort: z.string().max(20), to: z.string().max(40) }))
    .max(80),
});

/**
 * Checks a diagram. Returns { ok, errors, warnings, graph } where each problem is { key, nodeId?, params? }.
 * Error keys are translated on the screen.
 */
export function validateGraph(input) {
  const errors = [];
  const warnings = [];
  const shape = graphShape.safeParse(input);
  if (!shape.success) return { ok: false, errors: [{ key: 'bad_format' }], warnings, graph: null };
  const graph = shape.data;
  const byId = new Map();

  // Workflow variables: name -> value, from the "Variables" node. Stored params keep the {{names}};
  // `resolved` (returned below) has the values filled in and is what gets compiled.
  const vars = {};
  for (const n of graph.nodes) {
    if (n.type !== 'variables') continue;
    for (const v of Array.isArray(n.params?.vars) ? n.params.vars : []) if (v && typeof v.name === 'string') vars[v.name] = String(v.value ?? '');
  }
  const unknownVars = new Set();
  const resolvedParams = new Map();

  for (const n of graph.nodes) {
    if (byId.has(n.id)) errors.push({ key: 'duplicate_id', nodeId: n.id });
    byId.set(n.id, n);
    const def = CATALOG[n.type];
    if (!def) {
      errors.push({ key: 'unknown_type', nodeId: n.id });
      continue;
    }
    const raw = { ...(def.defaults ?? {}), ...n.params };
    const p = def.params.safeParse(n.type === 'variables' ? raw : fillVariables(raw, vars, unknownVars));
    if (!p.success) errors.push({ key: `bad_params.${n.type}`, nodeId: n.id });
    else {
      resolvedParams.set(n.id, p.data);
      if (n.type === 'variables') n.params = p.data;
      else n.params = raw;
    }
  }
  if (unknownVars.size) errors.push({ key: 'unknown_variable', params: { names: [...unknownVars].join(', ') } });
  for (const t of ONCE) if (graph.nodes.filter((n) => n.type === t).length > 1) errors.push({ key: `many_${t}` });
  const makeResolved = () => ({ nodes: graph.nodes.map((n) => ({ ...n, params: resolvedParams.get(n.id) ?? n.params })), edges: graph.edges });

  const out = new Map(); // nodeId -> [{port, to}]
  const incoming = new Map();
  const seen = new Set();
  for (const e of graph.edges) {
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (!from || !to || !CATALOG[from.type] || !CATALOG[to.type]) {
      errors.push({ key: 'bad_edge' });
      continue;
    }
    if (!CATALOG[from.type].outs.includes(e.fromPort)) errors.push({ key: 'bad_port', nodeId: e.from });
    if (CATALOG[to.type].input === false) errors.push({ key: 'into_trigger', nodeId: e.to });
    if (e.from === e.to) errors.push({ key: 'self_loop', nodeId: e.from });
    const k = `${e.from}:${e.fromPort}`;
    if (seen.has(k)) errors.push({ key: 'port_used_twice', nodeId: e.from });
    seen.add(k);
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push({ port: e.fromPort, to: e.to });
    incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  }

  const triggers = graph.nodes.filter((n) => n.type === 'trigger');
  if (triggers.length !== 1) errors.push({ key: triggers.length ? 'many_triggers' : 'no_trigger' });
  const sources = graph.nodes.filter((n) => SOURCES.includes(n.type));
  if (sources.length !== 1) errors.push({ key: sources.length ? 'many_sources' : 'no_source' });
  if (!graph.nodes.some((n) => n.type === 'end')) errors.push({ key: 'no_end' });
  if (errors.length) return { ok: false, errors, warnings, graph, resolved: null };

  const trigger = triggers[0];
  const first = out.get(trigger.id)?.[0];
  if (!first || !SOURCES.includes(byId.get(first.to)?.type)) errors.push({ key: 'trigger_needs_source', nodeId: trigger.id });

  // Every output must be connected (except End).
  for (const n of graph.nodes) {
    const ports = out.get(n.id)?.map((x) => x.port) ?? [];
    for (const port of CATALOG[n.type].outs) {
      if (!ports.includes(port)) errors.push({ key: 'dangling', nodeId: n.id, params: { port } });
    }
  }

  // Walk every path from the start. Context = what happened earlier on this path.
  const reached = new Set();
  const onStack = new Set();
  let cycle = false;
  const sends = [];
  const walk = (id, ctx) => {
    if (onStack.has(id)) {
      cycle = true;
      return;
    }
    const n = byId.get(id);
    reached.add(id);
    onStack.add(id);
    const c = { ...ctx };
    switch (n.type) {
      case 'branch.payment':
        if (!c.checked) errors.push({ key: 'needs_payment_check', nodeId: id });
        break;
      case 'check.payment':
        c.checked = true;
        break;
      case 'action.apology':
        if (c.source !== 'find.delayed') errors.push({ key: 'apology_needs_delayed', nodeId: id });
        if (c.payment === 'unpaid') errors.push({ key: 'apology_on_unpaid', nodeId: id });
        if (n.params.discountPercent > 0 && c.vip === 'other') errors.push({ key: 'discount_vip_only', nodeId: id });
        c.draft = true;
        break;
      case 'action.reminder':
        if (c.payment === 'paid') errors.push({ key: 'reminder_on_paid', nodeId: id });
        c.draft = true;
        break;
      case 'approval':
        c.approval = true;
        break;
      case 'parallel':
        if (c.par) errors.push({ key: 'nested_parallel', nodeId: id });
        c.par = 1;
        break;
      case 'join':
        if (!c.par) errors.push({ key: 'join_without_parallel', nodeId: id });
        c.par = 0;
        break;
      case 'action.send':
        if (!c.draft) errors.push({ key: 'send_needs_draft', nodeId: id });
        if (!c.approval) errors.push({ key: 'send_needs_approval', nodeId: id });
        sends.push(id);
        c.sent = true;
        break;
      case 'end':
        if (c.par) errors.push({ key: 'parallel_not_joined', nodeId: id });
        if (c.draft && !c.sent) warnings.push({ key: 'draft_not_sent', nodeId: id });
        break;
      default:
        if (SOURCES.includes(n.type)) c.source = n.type;
    }
    for (const { port, to } of out.get(id) ?? []) {
      const next = { ...c };
      if (n.type === 'branch.payment') next.payment = port;
      if (n.type === 'branch.vip') next.vip = port;
      walk(to, next);
    }
    onStack.delete(id);
  };
  walk(trigger.id, {});
  if (cycle) errors.push({ key: 'cycle' });
  for (const n of graph.nodes) if (!reached.has(n.id)) errors.push({ key: 'unreachable', nodeId: n.id });

  // Remove repeats (a node can be reached by several paths).
  const uniq = (list) => [...new Map(list.map((e) => [`${e.key}|${e.nodeId ?? ''}`, e])).values()];
  const finalErrors = uniq(errors);
  const ok = finalErrors.length === 0;
  return { ok, errors: finalErrors, warnings: uniq(warnings), graph, resolved: ok ? makeResolved() : null };
}

const AGENT_FOR = {
  'find.delayed': 'research', 'find.unpaid': 'research', 'find.customer': 'research', 'check.payment': 'research',
  'branch.payment': 'analysis', 'branch.vip': 'analysis',
  'action.apology': 'execution', 'action.reminder': 'execution', approval: 'execution', 'action.send': 'execution',
};

function taskText(n, branchNote) {
  const p = n.params;
  const t = {
    'find.delayed': `Find orders delayed more than ${p.hours} hours`,
    'find.unpaid': `Find unpaid orders${p.vipOnly ? ' of VIP customers' : ''}`,
    'find.customer': `Look up the customer ${p.email}`,
    'check.payment': 'Check the payment status of each order',
    'branch.payment': 'Split paid orders from unpaid orders',
    'branch.vip': 'Split VIP customers from the others',
    'action.apology': `Draft apology emails${p.discountPercent ? ` (VIP customers get a ${p.discountPercent}% discount)` : ''}${p.note ? `. Note: ${p.note}` : ''}`,
    'action.reminder': `Draft payment reminders${p.note ? `. Note: ${p.note}` : ''}`,
    approval: 'Wait for human approval (risk rules decide who)',
    'action.send': 'Send the approved emails',
  }[n.type];
  return branchNote ? `${t} (${branchNote})` : t;
}

/**
 * Turns a VALID graph into { prompt, plan }. plan.limits are enforced by the orchestrator:
 *   allowedTools  - execution tools this workflow may use
 *   maxDiscount   - highest discount percent allowed (0 = no discounts)
 *   executionAllowed - false for read-only workflows
 */
export function compileGraph(graph, name = 'Workflow') {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = new Map();
  for (const e of graph.edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e);
  }
  // Breadth-first order from the start, remembering the branch that led to each node.
  const trigger = graph.nodes.find((n) => n.type === 'trigger');
  const order = [];
  const note = new Map();
  const queue = [trigger.id];
  const done = new Set();
  while (queue.length) {
    const id = queue.shift();
    if (done.has(id)) continue;
    done.add(id);
    order.push(byId.get(id));
    for (const e of out.get(id) ?? []) {
      const from = byId.get(e.from);
      if (from.type.startsWith('branch.') && !note.has(e.to)) note.set(e.to, `${e.fromPort} only`);
      else if (from.type === 'parallel' && !note.has(e.to)) note.set(e.to, 'in parallel with the other branch');
      else if (note.has(e.from) && !note.has(e.to) && byId.get(e.to).type !== 'join') note.set(e.to, note.get(e.from));
      queue.push(e.to);
    }
  }

  const has = (type) => graph.nodes.some((n) => n.type === type);
  const source = graph.nodes.find((n) => SOURCES.includes(n.type));
  const apologies = graph.nodes.filter((n) => n.type === 'action.apology');
  const maxDiscount = Math.max(0, ...apologies.map((n) => n.params.discountPercent));
  const send = has('action.send');
  const remind = has('action.reminder');
  const apologize = apologies.length > 0;

  const allowedTools = [];
  if (apologize) allowedTools.push('draft_apology_email');
  if (remind) allowedTools.push('draft_payment_reminder');
  if (send) allowedTools.push('send_email');
  if (maxDiscount > 0 && send) allowedTools.push('issue_discount');
  const executionAllowed = allowedTools.length > 0;
  // Controls (see CATALOG): enforced by the orchestrator while the run works.
  const timeoutSeconds = graph.nodes.find((n) => n.type === 'timeout')?.params.seconds ?? null;
  const retryAttempts = graph.nodes.find((n) => n.type === 'retry')?.params.attempts ?? 1;
  const parallel = has('parallel');

  // A short request in the words the agents already understand; the plan and limits carry the details.
  let prompt;
  const p = source.params;
  if (source.type === 'find.delayed') {
    if (!executionAllowed) prompt = `Which orders are delayed more than ${p.hours} hours? Verify their payment status.`;
    else {
      prompt = `Check orders delayed more than ${p.hours} hours, verify payment status`;
      if (apologize) {
        prompt += `, and ${send ? 'send' : 'draft'} apologies`;
        if (maxDiscount > 0) prompt += ` with a ${maxDiscount}% discount for VIP customers only`;
      }
      prompt += '.';
      if (remind) prompt += ` ${send ? 'Send' : 'Draft'} payment reminders for unpaid orders.`;
    }
  } else if (source.type === 'find.unpaid') {
    prompt = `Which ${p.vipOnly ? 'VIP ' : ''}customers have not paid?`;
    if (remind) prompt += ` ${send ? 'Send them' : 'Draft'} payment reminders.`;
  } else {
    prompt = remind ? `Send a payment reminder to ${p.email}` : `Did ${p.email} pay? Show the customer's orders and payment status.`;
  }

  const steps = order
    .filter((n) => AGENT_FOR[n.type])
    .map((n) => ({ agent: AGENT_FOR[n.type], task: taskText(n, note.get(n.id)), nodeId: n.id }));
  steps.push({ agent: 'reviewer', task: 'Check the result against the records' });

  return {
    prompt,
    plan: {
      goal: `${name}: ${prompt}`.slice(0, 300),
      requiresExecution: executionAllowed,
      steps: steps.slice(0, 12),
      fromWorkflow: true,
      limits: { allowedTools, maxDiscount, executionAllowed, timeoutSeconds, retryAttempts, parallel },
    },
  };
}