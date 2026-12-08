// Ready-made diagrams. Users can load one on the canvas and change it.
const n = (id, type, x, y, params = {}) => ({ id, type, x, y, params });
const e = (from, fromPort, to) => ({ id: `${from}-${fromPort}-${to}`, from, fromPort, to });

export const TEMPLATES = [
  {
    key: 'late_orders',
    name: 'Late order apologies',
    graph: {
      nodes: [
        n('t', 'trigger', 40, 120),
        n('f', 'find.delayed', 260, 120, { hours: 48 }),
        n('c', 'check.payment', 500, 120),
        n('b', 'branch.payment', 740, 120),
        n('a', 'action.apology', 980, 40, { discountPercent: 10 }),
        n('p', 'approval', 1220, 40),
        n('s', 'action.send', 1460, 40),
        n('x', 'end', 1700, 120),
        n('x2', 'end', 980, 240),
      ],
      edges: [e('t', 'out', 'f'), e('f', 'out', 'c'), e('c', 'out', 'b'), e('b', 'paid', 'a'), e('b', 'unpaid', 'x2'), e('a', 'out', 'p'), e('p', 'out', 's'), e('s', 'out', 'x')],
    },
  },
  {
    key: 'unpaid_reminders',
    name: 'Unpaid reminders',
    graph: {
      nodes: [
        n('t', 'trigger', 40, 100),
        n('f', 'find.unpaid', 260, 100, { vipOnly: false }),
        n('r', 'action.reminder', 500, 100),
        n('p', 'approval', 740, 100),
        n('s', 'action.send', 980, 100),
        n('x', 'end', 1220, 100),
      ],
      edges: [e('t', 'out', 'f'), e('f', 'out', 'r'), e('r', 'out', 'p'), e('p', 'out', 's'), e('s', 'out', 'x')],
    },
  },
  {
    key: 'customer_check',
    name: 'Customer check (question only)',
    graph: {
      nodes: [n('t', 'trigger', 40, 100), n('f', 'find.customer', 260, 100, { email: 'customer@example.com' }), n('c', 'check.payment', 500, 100), n('x', 'end', 740, 100)],
      edges: [e('t', 'out', 'f'), e('f', 'out', 'c'), e('c', 'out', 'x')],
    },
  },  {
    key: 'safe_parallel',
    name: 'Apology and reminder together (with safeguards)',
    graph: {
      nodes: [
        n('t', 'trigger', 40, 140),
        n('f', 'find.delayed', 260, 140, { hours: 72 }),
        n('v', 'variables', 500, 140, { vars: [{ name: 'team', value: 'the Support Team' }] }),
        n('rt', 'retry', 740, 140, { attempts: 3 }),
        n('to', 'timeout', 980, 140, { seconds: 120 }),
        n('c', 'check.payment', 1220, 140),
        n('pa', 'parallel', 1460, 140),
        n('a', 'action.apology', 1700, 60, { discountPercent: 0, note: 'Sign the email as {{team}}' }),
        n('r', 'action.reminder', 1700, 240, { note: 'Sign the email as {{team}}' }),
        n('j', 'join', 1940, 140),
        n('p', 'approval', 2180, 140),
        n('s', 'action.send', 2420, 140),
        n('x', 'end', 2660, 140),
      ],
      edges: [
        e('t', 'out', 'f'), e('f', 'out', 'v'), e('v', 'out', 'rt'), e('rt', 'out', 'to'), e('to', 'out', 'c'), e('c', 'out', 'pa'),
        e('pa', 'a', 'a'), e('pa', 'b', 'r'), e('a', 'out', 'j'), e('r', 'out', 'j'),
        e('j', 'out', 'p'), e('p', 'out', 's'), e('s', 'out', 'x'),
      ],
    },
  },
];