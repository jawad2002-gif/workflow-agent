import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { Icon } from '../dashboard/Icon.jsx';
import { useAgentText } from '../dashboard/agentText.js';
import './builder-controls.css';
import { useBuilderText, NODE_META, GROUP_ORDER, GROUP_COLOR, DEFAULT_PARAMS } from './builderText.js';
import './builder.css';

const W = 200; // box width
const heightOf = (type) => (NODE_META[type].outs.length === 2 ? 104 : 72);
// Where an output dot sits, relative to the box's top-left corner.
const outY = (type, i) => (NODE_META[type].outs.length === 1 ? heightOf(type) / 2 : 46 + i * 30);
const IN_Y = 36;
const uid = () => `n${Math.random().toString(36).slice(2, 8)}`;
const START = () => ({ nodes: [{ id: uid(), type: 'trigger', x: 40, y: 100, params: {} }], edges: [] });
const curve = (x1, y1, x2, y2) => {
  const dx = Math.max(50, Math.abs(x2 - x1) / 2);
  return `M${x1} ${y1} C${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
};

export default function Builder({ notify, onGo }) {
  const { b } = useBuilderText();
  const { a: agentT } = useAgentText();
  const { can } = useAuth();
  const canDesign = can('workflow.design');
  const canRun = can('workflow.run');

  const [name, setName] = useState('');
  const [graph, setGraph] = useState(START);
  const [savedId, setSavedId] = useState(null);
  const [version, setVersion] = useState(null);
  const [snapshot, setSnapshot] = useState(() => JSON.stringify({ name: '', graph: START() }));
  const [list, setList] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [selected, setSelected] = useState(null); // { kind: 'node'|'edge', id }
  const [pending, setPending] = useState(null); // a line being dragged: { from, port, x, y }
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [zoom, setZoom] = useState(1);
  const dragRef = useRef(null);

  const { nodes, edges } = graph;
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const dirty = JSON.stringify({ name, graph }) !== snapshot;
  const errorNodes = useMemo(() => new Set((check?.errors ?? []).map((e) => e.nodeId).filter(Boolean)), [check]);
  const nodeLabel = (n) => b(`node.${n.type}`);

  const reloadList = useCallback(async () => {
    try {
      setList((await api.workflows()).data);
    } catch {
      /* the list is optional */
    }
  }, []);
  useEffect(() => {
    reloadList();
    api.workflowTemplates().then((r) => setTemplates(r.data)).catch(() => {});
  }, [reloadList]);

  // Ask the server to check the diagram (same rules that protect a real run).
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        setCheck((await api.previewWorkflow({ name: name || b('untitled'), graph })).data);
      } catch {
        setCheck(null);
      }
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, name]);

  const patch = (fn) => setGraph((g) => fn(g));
  const setParams = (id, params) => patch((g) => ({ ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, params: { ...n.params, ...params } } : n)) }));
  const connect = (from, port, to) => {
    if (!canDesign || from === to) return;
    const target = byId.get(to);
    if (!target || !NODE_META[target.type].input) return;
    patch((g) => ({
      ...g,
      edges: [...g.edges.filter((e) => !(e.from === from && e.fromPort === port)), { id: `${from}-${port}-${to}`, from, fromPort: port, to }],
    }));
  };
  const disconnect = (from, port) => patch((g) => ({ ...g, edges: g.edges.filter((e) => !(e.from === from && e.fromPort === port)) }));
  const removeNode = (id) => {
    patch((g) => ({ nodes: g.nodes.filter((n) => n.id !== id), edges: g.edges.filter((e) => e.from !== id && e.to !== id) }));
    setSelected(null);
  };
  const removeEdge = (id) => {
    patch((g) => ({ ...g, edges: g.edges.filter((e) => e.id !== id) }));
    setSelected(null);
  };

  // Add a box from the palette; if a box is selected, put it after that box and connect them.
  function addNode(type) {
    if (!canDesign) return;
    const sel = selected?.kind === 'node' ? byId.get(selected.id) : null;
    // Nothing selected: put the new box at the left, below the lowest box, so it never lands on another.
    let x = 40;
    let y = nodes.length ? Math.max(...nodes.map((n) => n.y + heightOf(n.type))) + 40 : 40;
    if (sel) {
      x = sel.x + W + 60;
      y = sel.y;
      while (nodes.some((n) => Math.abs(n.x - x) < W && Math.abs(n.y - y) < 90)) y += 130;
    }
    const node = { id: uid(), type, x, y, params: { ...(DEFAULT_PARAMS[type] ?? {}) } };
    setGraph((g) => {
      const next = { nodes: [...g.nodes, node], edges: g.edges };
      if (sel && NODE_META[type].input) {
        const free = NODE_META[sel.type].outs.find((p) => !g.edges.some((e) => e.from === sel.id && e.fromPort === p));
        if (free) next.edges = [...g.edges, { id: `${sel.id}-${free}-${node.id}`, from: sel.id, fromPort: free, to: node.id }];
      }
      return next;
    });
    setSelected({ kind: 'node', id: node.id });
  }

  // ----- dragging boxes and lines -----
  const toCanvas = (e) => {
    const r = canvasRef.current.getBoundingClientRect(); // already scaled by the zoom
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom };
  };
  function onNodeDown(e, n) {
    if (e.target.closest('[data-port]')) return;
    e.stopPropagation();
    setSelected({ kind: 'node', id: n.id });
    if (!canDesign) return;
    const p = toCanvas(e);
    dragRef.current = { id: n.id, dx: p.x - n.x, dy: p.y - n.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onNodeMove(e) {
    const d = dragRef.current;
    if (!d) return;
    const p = toCanvas(e);
    const x = Math.max(0, Math.round(p.x - d.dx));
    const y = Math.max(0, Math.round(p.y - d.dy));
    d.moved = true;
    setGraph((g) => ({ ...g, nodes: g.nodes.map((n) => (n.id === d.id ? { ...n, x, y } : n)) }));
  }
  const onNodeUp = () => {
    dragRef.current = null;
  };
  function onPortDown(e, n, port) {
    if (!canDesign) return;
    e.stopPropagation();
    e.preventDefault();
    const p = toCanvas(e);
    setPending({ from: n.id, port, x: p.x, y: p.y });
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPortMove(e) {
    if (!pending) return;
    const p = toCanvas(e);
    setPending((s) => s && { ...s, x: p.x, y: p.y });
  }
  function onPortUp(e) {
    if (!pending) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node]');
    if (el) connect(pending.from, pending.port, el.getAttribute('data-node'));
    setPending(null);
  }

  // Delete key removes the selected box or line (not while typing in a field).
  useEffect(() => {
    const onKey = (e) => {
      if (!canDesign || !selected) return;
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      e.preventDefault();
      if (selected.kind === 'node') removeNode(selected.id);
      else removeEdge(selected.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Zoom so a whole diagram fits the visible canvas (never bigger than 100%).
  const fitTo = (ns) => {
    const w = Math.max(900, ...ns.map((n) => n.x + W + 160));
    const avail = wrapRef.current?.clientWidth ?? w;
    setZoom(Math.max(0.6, Math.min(1, Math.round((avail / w) * 20) / 20))); // never smaller than 60% so the text stays readable
  };
  const zoomBy = (d) => setZoom((z) => Math.max(0.4, Math.min(1.5, Math.round((z + d) * 20) / 20)));

  // ----- file actions -----
  const confirmDiscard = () => !dirty || window.confirm(b('confirm.discard'));
  function load(wf) {
    setName(wf.name);
    setGraph({ nodes: wf.graph.nodes, edges: wf.graph.edges });
    setSavedId(wf.id ?? null);
    setVersion(wf.version ?? null);
    setSnapshot(JSON.stringify({ name: wf.name, graph: { nodes: wf.graph.nodes, edges: wf.graph.edges } }));
    setSelected(null);
    setStarted(false);
    fitTo(wf.graph.nodes);
  }
  const newWorkflow = () => {
    if (!confirmDiscard()) return;
    const g = START();
    setName('');
    setGraph(g);
    setSavedId(null);
    setVersion(null);
    setSnapshot(JSON.stringify({ name: '', graph: g }));
    setSelected(null);
    setStarted(false);
    setZoom(1);
  };
  async function openSaved(id) {
    if (!id || !confirmDiscard()) return;
    try {
      load((await api.workflow(id)).data);
    } catch (e) {
      notify?.(e.message || b('err.generic'), 'error');
    }
  }
  function openTemplate(key) {
    const t = templates.find((x) => x.key === key);
    if (!t || !confirmDiscard()) return;
    const g = structuredClone(t.graph);
    setName(t.name);
    setGraph(g);
    setSavedId(null);
    setVersion(null);
    setSnapshot(JSON.stringify({ name: '', graph: START() })); // a template is a new, unsaved workflow
    setSelected(null);
    setStarted(false);
    fitTo(g.nodes);
  }
  async function save() {
    if (!canDesign) return null;
    const title = name.trim() || b('untitled');
    setBusy(true);
    try {
      const body = { name: title, graph };
      const r = savedId ? await api.updateWorkflow(savedId, body) : await api.createWorkflow(body);
      setName(r.data.name);
      setSavedId(r.data.id);
      setVersion(r.data.version);
      setSnapshot(JSON.stringify({ name: r.data.name, graph }));
      notify?.(b('saved.ok', { v: r.data.version }));
      reloadList();
      return r.data;
    } catch (e) {
      notify?.(e.message || b('err.generic'), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!savedId || !window.confirm(b('confirm.delete'))) return;
    try {
      await api.deleteWorkflow(savedId);
      notify?.(b('deleted.ok'));
      const g = START();
      setName('');
      setGraph(g);
      setSavedId(null);
      setVersion(null);
      setSnapshot(JSON.stringify({ name: '', graph: g }));
      reloadList();
    } catch (e) {
      notify?.(e.message || b('err.generic'), 'error');
    }
  }
  async function run() {
    setBusy(true);
    try {
      await api.runWorkflow(savedId);
      setStarted(true);
      notify?.(b('run.started'));
      reloadList();
    } catch (e) {
      notify?.(e.message || b('err.generic'), 'error');
    } finally {
      setBusy(false);
    }
  }

  const runBlocked = !canRun ? '' : !savedId || dirty ? b('run.needSave') : !check?.ok ? b('run.needValid') : null;

  // ----- drawing helpers -----
  const summary = (n) => {
    const p = n.params ?? {};
    switch (n.type) {
      case 'find.delayed': return b('sum.hours', { n: p.hours ?? '?' });
      case 'find.unpaid': return p.vipOnly ? b('sum.vipOnly') : b('sum.all');
      case 'find.customer': return p.email ? b('sum.email', { e: p.email }) : b('p.email');
      case 'action.apology': return p.note ? b('sum.note', { t: p.note }) : p.discountPercent ? b('sum.discount', { n: p.discountPercent }) : b('sum.nodiscount');
      case 'action.reminder': return p.note ? b('sum.note', { t: p.note }) : b(`node.${n.type}.d`).split('.')[0];
      case 'approval': return b('sum.risk');
      case 'variables': return b('sum.vars', { n: (p.vars ?? []).length });
      case 'retry': return b('sum.attempts', { n: p.attempts ?? '?' });
      case 'timeout': return b('sum.seconds', { n: p.seconds ?? '?' });
      default: return b(`node.${n.type}.d`).split('.')[0];
    }
  };
  const size = useMemo(() => {
    const maxX = Math.max(900, ...nodes.map((n) => n.x + W + 160));
    const maxY = Math.max(420, ...nodes.map((n) => n.y + heightOf(n.type) + 140));
    return { w: maxX, h: maxY };
  }, [nodes]);
  const dotXY = (n, port) => {
    const i = NODE_META[n.type].outs.indexOf(port);
    return { x: n.x + W, y: n.y + outY(n.type, i) };
  };

  const sel = selected?.kind === 'node' ? byId.get(selected.id) : null;
  const selEdge = selected?.kind === 'edge' ? edges.find((e) => e.id === selected.id) : null;
  const groups = GROUP_ORDER.map((g) => ({
    g,
    types: Object.keys(NODE_META).filter((t) => NODE_META[t].group === g && (t !== 'trigger' || !nodes.some((n) => n.type === 'trigger'))),
  })).filter((x) => x.types.length);
  const errText = (er) => b(`v.${er.key.startsWith('bad_params') ? 'bad_params' : er.key}`, { port: er.params?.port ? b(`port.${er.params.port}`) : '', names: er.params?.names ?? '' });

  return (
    <section className="bld" aria-label={b('title')}>
      <header className="bld-head">
        <div>
          <h2>{b('title')}</h2>
          <p className="dx-sub">{b('sub')}</p>
        </div>
      </header>

      <div className="bld-bar dx-card">
        <input className="bld-name" value={name} disabled={!canDesign} placeholder={b('name.ph')} aria-label={b('name')} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <span className={`bld-state ${dirty ? 'is-dirty' : 'is-clean'}`}>{dirty ? b('unsaved') : savedId ? `${b('saved')}${version ? ` · v${version}` : ''}` : ''}</span>
        <select value="" onChange={(e) => openSaved(e.target.value)} aria-label={b('open')}>
          <option value="">{b('open')}</option>
          {list.map((w) => (
            <option key={w.id} value={w.id}>{w.name} (v{w.version})</option>
          ))}
        </select>
        <select value="" onChange={(e) => openTemplate(e.target.value)} aria-label={b('templates')}>
          <option value="">{b('templates')}</option>
          {templates.map((t) => (
            <option key={t.key} value={t.key}>{t.name}</option>
          ))}
        </select>
        <button type="button" className="bld-btn" onClick={newWorkflow}>{b('new')}</button>
        {canDesign && savedId && <button type="button" className="bld-btn bld-btn--danger" onClick={remove}>{b('delete')}</button>}
        {canDesign && <button type="button" className="bld-btn bld-btn--primary" disabled={busy || !dirty} onClick={save}>{b('save')}</button>}
        {canRun && (
          <button type="button" className="bld-btn bld-btn--run" disabled={busy || runBlocked !== null} title={runBlocked || ''} onClick={run}>
            <Icon name="bolt" size={16} /> {b('run')}
          </button>
        )}
      </div>
      {!canDesign && <p className="bld-note">{b('readonly')}</p>}
      {runBlocked && canRun && <p className="bld-note">{runBlocked}</p>}
      {started && (
        <div className="bld-started" role="status">
          <span>{b('run.started')}</span>
          <button type="button" className="bld-btn" onClick={() => onGo?.('approvals')}>{b('run.goApprovals')}</button>
          <button type="button" className="bld-btn" onClick={() => onGo?.('agents')}>{b('run.goAgents')}</button>
        </div>
      )}

      <div className="bld-body">
        {canDesign && (
          <aside className="bld-palette dx-card" aria-label={b('palette')}>
            <h4>{b('palette')}</h4>
            <p className="dx-sub">{b('palette.hint')}</p>
            {groups.map(({ g, types }) => (
              <div key={g} className="bld-group">
                <div className="bld-group__t" style={{ color: GROUP_COLOR[g] }}>{b(`group.${g}`)}</div>
                {types.map((t) => (
                  <button key={t} type="button" className="bld-chip" style={{ '--c': GROUP_COLOR[g] }} title={b(`node.${t}.d`)} onClick={() => addNode(t)}>
                    <Icon name={NODE_META[t].icon} size={15} /> {b(`node.${t}`)}
                  </button>
                ))}
              </div>
            ))}
          </aside>
        )}

        <div className="bld-wrap dx-card" ref={wrapRef} onPointerDown={() => setSelected(null)}>
          <div dir="ltr" style={{ width: size.w * zoom, height: size.h * zoom }}>
          <div className="bld-canvas" ref={canvasRef} style={{ width: size.w, height: size.h, transform: `scale(${zoom})`, transformOrigin: "0 0" }}>
            <svg className="bld-edges" width={size.w} height={size.h} aria-hidden="true">
              <defs>
                <marker id="bld-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0 0 10 5 0 10z" fill="currentColor" />
                </marker>
              </defs>
              {edges.map((e) => {
                const from = byId.get(e.from);
                const to = byId.get(e.to);
                if (!from || !to) return null;
                const a = dotXY(from, e.fromPort);
                const d = curve(a.x, a.y, to.x, to.y + IN_Y);
                const on = selected?.kind === 'edge' && selected.id === e.id;
                return (
                  <g key={e.id}>
                    <path d={d} className={`bld-edge ${on ? 'is-on' : ''}`} markerEnd="url(#bld-arrow)" />
                    <path d={d} className="bld-edge__hit" onPointerDown={(ev) => { ev.stopPropagation(); setSelected({ kind: 'edge', id: e.id }); }} />
                  </g>
                );
              })}
              {pending && (() => {
                const from = byId.get(pending.from);
                const a = dotXY(from, pending.port);
                return <path d={curve(a.x, a.y, pending.x, pending.y)} className="bld-edge bld-edge--pending" />;
              })()}
            </svg>

            {nodes.map((n) => {
              const meta = NODE_META[n.type];
              const color = GROUP_COLOR[meta.group];
              const h = heightOf(n.type);
              return (
                <div
                  key={n.id}
                  data-node={n.id}
                  className={`bld-node ${selected?.kind === 'node' && selected.id === n.id ? 'is-sel' : ''} ${errorNodes.has(n.id) ? 'has-err' : ''} ${canDesign ? 'can-drag' : ''} ${meta.outs.length > 1 ? 'is-branch' : ''}`}
                  style={{ left: n.x, top: n.y, width: W, height: h, '--c': color }}
                  onPointerDown={(e) => onNodeDown(e, n)}
                  onPointerMove={onNodeMove}
                  onPointerUp={onNodeUp}
                  onPointerCancel={onNodeUp}
                >
                  {meta.input && <span className="bld-port bld-port--in" style={{ top: IN_Y - 8 }} />}
                  <div className="bld-node__head"><Icon name={meta.icon} size={15} /> <span dir="auto">{nodeLabel(n)}</span></div>
                  <div className="bld-node__body" dir="auto">{summary(n)}</div>
                  {meta.outs.map((p, i) => (
                    <span key={p}>
                      {meta.outs.length > 1 && <span className="bld-portlabel" style={{ top: outY(n.type, i) - 9 }} dir="auto">{b(`port.${p}`)}</span>}
                      <span
                        data-port={p}
                        className={`bld-port bld-port--out ${edges.some((e) => e.from === n.id && e.fromPort === p) ? 'is-used' : ''}`}
                        style={{ top: outY(n.type, i) - 8 }}
                        onPointerDown={(e) => onPortDown(e, n, p)}
                        onPointerMove={onPortMove}
                        onPointerUp={onPortUp}
                        onPointerCancel={() => setPending(null)}
                      />
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
          </div>
        </div>

        <aside className="bld-side dx-card">
          {sel ? (
            <div className="bld-props">
              <h4 style={{ color: GROUP_COLOR[NODE_META[sel.type].group] }}>{nodeLabel(sel)}</h4>
              <p className="dx-sub">{b(`node.${sel.type}.d`)}</p>
              {sel.type === 'find.delayed' && (
                <label>{b('p.hours')}
                  <input type="number" min="1" max="720" disabled={!canDesign} value={sel.params.hours ?? ''} onChange={(e) => setParams(sel.id, { hours: e.target.value === '' ? '' : Number(e.target.value) })} />
                </label>
              )}
              {sel.type === 'find.unpaid' && (
                <label className="bld-check"><input type="checkbox" disabled={!canDesign} checked={Boolean(sel.params.vipOnly)} onChange={(e) => setParams(sel.id, { vipOnly: e.target.checked })} /> {b('p.vipOnly')}</label>
              )}
              {sel.type === 'find.customer' && (
                <label>{b('p.email')}
                  <input type="email" disabled={!canDesign} value={sel.params.email ?? ''} onChange={(e) => setParams(sel.id, { email: e.target.value })} />
                </label>
              )}
              {sel.type === 'action.apology' && (
                <label>{b('p.discountPercent')}
                  <input type="number" min="0" max="20" disabled={!canDesign} value={sel.params.discountPercent ?? ''} onChange={(e) => setParams(sel.id, { discountPercent: e.target.value === '' ? '' : Number(e.target.value) })} />
                </label>
              )}
              {(sel.type === 'action.apology' || sel.type === 'action.reminder') && (
                <label>{b('p.note')}
                  <input type="text" maxLength={200} disabled={!canDesign} value={sel.params.note ?? ''} onChange={(e) => setParams(sel.id, { note: e.target.value })} />
                </label>
              )}
              {sel.type === 'retry' && (
                <label>{b('p.attempts')}
                  <input type="number" min="2" max="5" disabled={!canDesign} value={sel.params.attempts ?? ''} onChange={(e) => setParams(sel.id, { attempts: e.target.value === '' ? '' : Number(e.target.value) })} />
                </label>
              )}
              {sel.type === 'timeout' && (
                <label>{b('p.seconds')}
                  <input type="number" min="10" max="600" disabled={!canDesign} value={sel.params.seconds ?? ''} onChange={(e) => setParams(sel.id, { seconds: e.target.value === '' ? '' : Number(e.target.value) })} />
                </label>
              )}
              {sel.type === 'variables' && (
                <div className="bld-vars">
                  <h5>{b('p.vars')}</h5>
                  {(sel.params.vars ?? []).map((v, i) => (
                    <div className="bld-var" key={i}>
                      <input dir="ltr" placeholder={b('p.varName')} aria-label={b('p.varName')} maxLength={30} disabled={!canDesign} value={v.name}
                        onChange={(e) => setParams(sel.id, { vars: sel.params.vars.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                      <input placeholder={b('p.varValue')} aria-label={b('p.varValue')} maxLength={200} disabled={!canDesign} value={v.value}
                        onChange={(e) => setParams(sel.id, { vars: sel.params.vars.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                      {canDesign && <button type="button" className="bld-btn" aria-label={b('p.removeVar')} onClick={() => setParams(sel.id, { vars: sel.params.vars.filter((_, j) => j !== i) })}>×</button>}
                    </div>
                  ))}
                  {canDesign && (sel.params.vars ?? []).length < 10 && (
                    <button type="button" className="bld-btn" onClick={() => setParams(sel.id, { vars: [...(sel.params.vars ?? []), { name: '', value: '' }] })}>{b('p.addVar')}</button>
                  )}
                  <p className="dx-sub">{b('p.varHelp')}</p>
                </div>
              )}
              {NODE_META[sel.type].outs.length > 0 && (
                <div className="bld-conns">
                  <h5>{b('p.connect')}</h5>
                  {NODE_META[sel.type].outs.map((p) => {
                    const cur = edges.find((e) => e.from === sel.id && e.fromPort === p);
                    return (
                      <label key={p}>{b(`port.${p}`)} →
                        <select disabled={!canDesign} value={cur?.to ?? ''} onChange={(e) => (e.target.value ? connect(sel.id, p, e.target.value) : disconnect(sel.id, p))}>
                          <option value="">{b('p.none')}</option>
                          {nodes.filter((n) => n.id !== sel.id && NODE_META[n.type].input).map((n) => (
                            <option key={n.id} value={n.id}>{nodeLabel(n)} ({n.id.slice(-3)})</option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                </div>
              )}
              {canDesign && <button type="button" className="bld-btn bld-btn--danger" onClick={() => removeNode(sel.id)}>{b('p.remove')}</button>}
            </div>
          ) : selEdge ? (
            <div className="bld-props">
              <p>{nodeLabel(byId.get(selEdge.from))} → {nodeLabel(byId.get(selEdge.to))}</p>
              {canDesign && <button type="button" className="bld-btn bld-btn--danger" onClick={() => removeEdge(selEdge.id)}>{b('delete')}</button>}
            </div>
          ) : (
            <p className="dx-sub">{b('p.help')}</p>
          )}

          <div className="bld-check-box">
            <h4>{b('check.title')}</h4>
            {check?.ok ? (
              <p className="bld-ok">{b('check.ok')}</p>
            ) : (
              <>
                <p className="bld-bad">{b('check.errors', { n: check?.errors?.length ?? 0 })}</p>
                <ul>
                  {(check?.errors ?? []).map((er, i) => (
                    <li key={`${er.key}${er.nodeId ?? ''}${i}`}>
                      <button type="button" className="bld-link" onClick={() => er.nodeId && setSelected({ kind: 'node', id: er.nodeId })}>
                        {er.nodeId && byId.get(er.nodeId) ? `${nodeLabel(byId.get(er.nodeId))}: ` : ''}{errText(er)}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {(check?.warnings?.length ?? 0) > 0 && (
              <>
                <h5>{b('check.warnings')}</h5>
                <ul>{check.warnings.map((w, i) => <li key={i} className="bld-warn">{errText(w)}</li>)}</ul>
              </>
            )}
          </div>

          {check?.ok && check.plan && (
            <div className="bld-plan">
              <h4>{b('plan.title')}</h4>
              <p className="bld-req">“{check.prompt}”</p>
              <ol>
                {check.plan.steps.map((s, i) => (
                  <li key={i}><b>{agentT(`short.${s.agent}`)}</b> {s.task}</li>
                ))}
              </ol>
              <h5>{b('plan.limits')}</h5>
              <p className="dx-sub">
                {check.plan.limits.allowedTools.length ? `${b('plan.tools')}: ${check.plan.limits.allowedTools.join(', ')}` : b('plan.noTools')}
                {check.plan.limits.maxDiscount > 0 && ` · ${b('plan.discount', { n: check.plan.limits.maxDiscount })}`}
              </p>
              {(check.plan.limits.timeoutSeconds || check.plan.limits.retryAttempts > 1 || check.plan.limits.parallel) && (
                <p className="dx-sub">
                  {[
                    check.plan.limits.timeoutSeconds && b('plan.timeout', { n: check.plan.limits.timeoutSeconds }),
                    check.plan.limits.retryAttempts > 1 && b('plan.retry', { n: check.plan.limits.retryAttempts }),
                    check.plan.limits.parallel && b('plan.parallel'),
                  ].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          )}
        </aside>
      </div>
      <div className="bld-zoom" dir="ltr">
        <button type="button" className="bld-btn" onClick={() => zoomBy(-0.1)} aria-label={b('zoom.out')}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" className="bld-btn" onClick={() => zoomBy(0.1)} aria-label={b('zoom.in')}>+</button>
        <button type="button" className="bld-btn" onClick={() => fitTo(nodes)}>{b('zoom.fit')}</button>
      </div>
    </section>
  );
}