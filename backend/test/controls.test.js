// Step 7: workflow controls - variables, retry, timeout and parallel branches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGraph, compileGraph } from '../src/workflows/graph.js';
import { TEMPLATES } from '../src/workflows/templates.js';

const tpl = (k) => structuredClone(TEMPLATES.find((t) => t.key === k).graph);
const keys = (v) => v.errors.map((e) => e.key);
const E = (from, fromPort, to) => ({ id: `${from}-${fromPort}-${to}`, from, fromPort, to });

// trigger -> find.delayed -> check -> <extra controls> -> end
function simple(extraNodes = [], chain = []) {
  const nodes = [
    { id: 't', type: 'trigger', params: {} }, { id: 'f', type: 'find.delayed', params: { hours: 24 } },
    { id: 'c', type: 'check.payment', params: {} }, ...extraNodes, { id: 'x', type: 'end', params: {} },
  ];
  const ids = ['t', 'f', ...chain, 'c', 'x'];
  const edges = ids.slice(0, -1).map((id, i) => E(id, 'out', ids[i + 1]));
  return { nodes, edges };
}

test('the new template is valid and compiles with all controls', () => {
  const v = validateGraph(tpl('safe_parallel'));
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const c = compileGraph(v.resolved, 'Pro');
  assert.deepEqual({ t: c.plan.limits.timeoutSeconds, r: c.plan.limits.retryAttempts, p: c.plan.limits.parallel }, { t: 120, r: 3, p: true });
  assert.match(JSON.stringify(c.plan.steps), /Sign the email as the Support Team/, 'variable filled in');
  assert.match(JSON.stringify(c.plan.steps), /in parallel/);
});

test('without controls the limits stay off', () => {
  const c = compileGraph(validateGraph(tpl('late_orders')).resolved, 'Late');
  assert.equal(c.plan.limits.timeoutSeconds, null);
  assert.equal(c.plan.limits.retryAttempts, 1);
  assert.equal(c.plan.limits.parallel, false);
});

test('variables: the saved diagram keeps {{names}}, the compiled one has the values', () => {
  const g = tpl('safe_parallel');
  const v = validateGraph(g);
  assert.equal(v.graph.nodes.find((n) => n.id === 'a').params.note, 'Sign the email as {{team}}');
  assert.equal(v.resolved.nodes.find((n) => n.id === 'a').params.note, 'Sign the email as the Support Team');
});

test('variables: an unknown name is an error; a variable can fill a number', () => {
  let g = tpl('safe_parallel');
  g.nodes.find((n) => n.id === 'a').params.note = 'Hello {{nope}}';
  const v = validateGraph(g);
  assert.ok(keys(v).includes('unknown_variable'));
  assert.match(v.errors.find((e) => e.key === 'unknown_variable').params.names, /nope/);

  g = tpl('safe_parallel');
  g.nodes.find((n) => n.id === 'v').params.vars.push({ name: 'hrs', value: '96' });
  g.nodes.find((n) => n.id === 'f').params.hours = '{{hrs}}';
  const ok = validateGraph(g);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.match(compileGraph(ok.resolved).prompt, /more than 96 hours/);
});

test('each control can be used only once; values are range-checked', () => {
  const two = simple([{ id: 'r1', type: 'retry', params: {} }, { id: 'r2', type: 'retry', params: {} }], ['r1', 'r2']);
  assert.ok(keys(validateGraph(two)).includes('many_retry'));
  const bad = simple([{ id: 'to', type: 'timeout', params: { seconds: 5 } }], ['to']);
  assert.ok(keys(validateGraph(bad)).some((k) => k.startsWith('bad_params.timeout')));
  const bad2 = simple([{ id: 'r', type: 'retry', params: { attempts: 9 } }], ['r']);
  assert.ok(keys(validateGraph(bad2)).some((k) => k.startsWith('bad_params.retry')));
  const good = simple([{ id: 'r', type: 'retry', params: { attempts: 2 } }, { id: 'to', type: 'timeout', params: { seconds: 30 } }], ['r', 'to']);
  assert.equal(validateGraph(good).ok, true);
});

test('parallel needs a join, and a join needs a parallel', () => {
  const g = tpl('safe_parallel');
  g.nodes = g.nodes.filter((n) => n.id !== 'j');
  g.edges = g.edges.filter((e) => e.from !== 'j' && e.to !== 'j');
  g.edges.push(E('a', 'out', 'p'), E('r', 'out', 'p'));
  assert.ok(keys(validateGraph(g)).includes('parallel_not_joined'));

  const h = simple([{ id: 'j', type: 'join', params: {} }], ['j']);
  assert.ok(keys(validateGraph(h)).includes('join_without_parallel'));
});

test('safety rules still apply inside parallel branches', () => {
  const g = tpl('safe_parallel');
  g.edges = g.edges.filter((e) => e.from !== 'p' && e.to !== 'p'); g.nodes = g.nodes.filter((n) => n.id !== 'p'); // approval removed from the path
  g.edges.push(E('j', 'out', 's'));
  assert.ok(keys(validateGraph(g)).includes('send_needs_approval'));
});

test('the "in parallel" note stops at the Join', () => {
  const c = compileGraph(validateGraph(tpl('safe_parallel')).resolved, 'Pro');
  const t = (re) => c.plan.steps.find((s) => re.test(s.task)).task;
  assert.match(t(/apology/), /in parallel/);
  assert.doesNotMatch(t(/human approval/), /in parallel/);
  assert.doesNotMatch(t(/Send the approved/), /in parallel/);
});