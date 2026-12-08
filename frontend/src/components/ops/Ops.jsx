import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { useOpsText } from './opsText.js';
import { useLive } from '../../live.js';
import { useCollabText } from '../collab/collabText.js';
import Comments from '../collab/Comments.jsx';
import '../history/history.css';
import '../knowledge/knowledge.css';
import './ops.css';

const TABS = ['reports', 'inventory', 'tasks', 'integrations'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function Ops({ notify }) {
  const { o, locale } = useOpsText();
  const { can } = useAuth();
  const canOps = can('ops.manage');
  const [tab, setTab] = useState('reports');
  const fail = (e) => notify?.(e?.message && e.message !== 'NETWORK' ? e.message : o('err.generic'), 'error');
  const fmt = (d) => new Date(d).toLocaleDateString(locale);

  return (
    <section className="hs kn op">
      <header>
        <h2>{o('o.title')}</h2>
        <p className="dx-sub">{o('o.sub')}</p>
      </header>
      <div className="kn-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-on' : ''} onClick={() => setTab(t)}>{o(`o.tab.${t}`)}</button>
        ))}
      </div>
      {tab === 'reports' && <Reports o={o} notify={notify} fail={fail} />}
      {tab === 'inventory' && <Inventory o={o} canOps={canOps} notify={notify} fail={fail} />}
      {tab === 'tasks' && <Tasks o={o} canOps={canOps} notify={notify} fail={fail} fmt={fmt} />}
      {tab === 'integrations' && <Integrations o={o} canKeys={can('apikeys.manage')} notify={notify} fail={fail} />}
    </section>
  );
}

function Reports({ o, notify, fail }) {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(null);
  const [data, setData] = useState(null);
  const [order, setOrder] = useState('');

  useEffect(() => { api.opsReports().then((r) => setList(r.data)).catch(fail); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  async function preview(name) {
    if (open === name) { setOpen(null); return; }
    try { setData((await api.opsReport(name)).data); setOpen(name); } catch (e) { fail(e); }
  }
  async function download(path, file) {
    try { await api.download(path, file); notify?.(o('r.downloaded'), 'success'); } catch (e) { fail(e); }
  }

  return (
    <>
      <div className="op-grid">
        {list.map((r) => (
          <div key={r.name} className="dx-card op-card">
            <h3>{o(`r.name.${r.name}`)}</h3>
            <p className="dx-sub">{r.columns.join(' · ')}</p>
            <div className="hs-acts">
              <button className="hs-btn" onClick={() => preview(r.name)}>{open === r.name ? o('r.hide') : o('r.preview')}</button>
              <button className="hs-btn hs-btn--primary" onClick={() => download(`/ops/reports/${r.name}?format=csv`, `${r.name}.csv`)}>{o('r.csv')}</button>
              <button className="hs-btn hs-btn--primary" onClick={() => download(`/ops/reports/${r.name}?format=xlsx`, `${r.name}.xlsx`)}>{o('r.excel')}</button>
            </div>
          </div>
        ))}
      </div>
      {open && data && (
        <div className="hs-table dx-card">
          <p className="dx-sub">{o('r.rows', { n: data.rows.length })}</p>
          {data.rows.length === 0 ? <p className="hs-empty">{o('r.empty')}</p> : (
            <div className="op-scroll">
              <table>
                <thead><tr>{data.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>
                  {data.rows.slice(0, 10).map((row, i) => (
                    <tr key={i} className="hs-row--plain">{data.keys.map((k) => <td key={k} dir="auto">{String(row[k] ?? '').replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}).*Z$/, '$1 $2')}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <div className="dx-card op-card">
        <h3>{o('r.invoice')}</h3>
        <p className="dx-sub">{o('r.invoiceHelp')}</p>
        <div className="kn-row">
          <input className="kn-q" dir="ltr" placeholder={o('r.invoicePh')} aria-label={o('r.invoicePh')} value={order} onChange={(e) => setOrder(e.target.value.trim())} />
          <button className="hs-btn hs-btn--primary" disabled={!UUID.test(order)} onClick={() => download(`/ops/reports/invoice/${order}?format=csv`, 'invoice.csv')}>{o('r.csv')}</button>
          <button className="hs-btn hs-btn--primary" disabled={!UUID.test(order)} onClick={() => download(`/ops/reports/invoice/${order}?format=xlsx`, 'invoice.xlsx')}>{o('r.excel')}</button>
        </div>
      </div>
      <p className="dx-sub">{o('r.csvHelp')}</p>
    </>
  );
}

function Inventory({ o, canOps, notify, fail }) {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [low, setLow] = useState(false);
  const [edit, setEdit] = useState({});

  const load = useCallback(async () => {
    try { setRows((await api.opsInventory({ low, search })).data); } catch (e) { fail(e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [low, search]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  async function save(p) {
    const stock = Number(edit[p.id]);
    if (!Number.isInteger(stock) || stock < 0) return;
    try { await api.opsAdjustStock(p.id, { stock }); notify?.(o('i.saved'), 'success'); setEdit((e) => { const n = { ...e }; delete n[p.id]; return n; }); await load(); } catch (e) { fail(e); }
  }

  return (
    <>
      {!canOps && <p className="dx-note">{o('o.readonly')}</p>}
      <div className="kn-row">
        <input className="kn-q" placeholder={o('i.search')} aria-label={o('i.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="kn-check"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} /> {o('i.low')}</label>
      </div>
      <div className="hs-table dx-card">
        {rows.length === 0 ? <p className="hs-empty">{o('i.empty')}</p> : (
          <table>
            <thead><tr><th>{o('i.col.sku')}</th><th>{o('i.col.name')}</th><th>{o('i.col.stock')}</th><th>{o('i.col.reorder')}</th><th>{o('i.col.price')}</th><th>{o('i.col.state')}</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="hs-row--plain">
                  <td dir="ltr"><strong>{p.sku}</strong></td>
                  <td>{p.name}</td>
                  <td>
                    {canOps ? (
                      <div className="hs-acts">
                        <input type="number" min="0" className="op-num" dir="ltr" aria-label={o('i.col.stock')} value={edit[p.id] ?? p.stock} onChange={(e) => setEdit({ ...edit, [p.id]: e.target.value })} />
                        {edit[p.id] !== undefined && Number(edit[p.id]) !== p.stock && <button className="hs-btn" onClick={() => save(p)}>{o('i.save')}</button>}
                      </div>
                    ) : p.stock}
                  </td>
                  <td dir="ltr">{p.reorderLevel}</td>
                  <td dir="ltr">{p.price.toFixed(2)}</td>
                  <td><span className={`hs-st ${p.state === 'ok' ? 'hs-st--completed' : p.state === 'low' ? 'hs-st--awaiting_approval' : 'hs-st--failed'}`}>{o(`i.state.${p.state}`)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function Tasks({ o, canOps, notify, fail, fmt }) {
  const { c } = useCollabText();
  const { user } = useAuth();
  const [tasks, setTasks] = useState([]);
  const [people, setPeople] = useState([]);
  const [mine, setMine] = useState(false);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState({ title: '', priority: 'normal', dueDate: '', assigneeId: '' });
  const load = useCallback(async () => { try { setTasks((await api.opsTasks(mine)).data); } catch (e) { fail(e); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [mine]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.people().then((r) => setPeople(r.data)).catch(() => {}); }, []);
  // A teammate added, finished, assigned or commented on a task: refresh at once.
  useLive(load, { filter: (m) => m.type === 'comment' || (m.type === 'audit' && String(m.action).startsWith('ops.task')) });

  async function add(e) {
    e.preventDefault();
    try {
      await api.opsAddTask({ title: form.title, priority: form.priority, ...(form.dueDate ? { dueDate: form.dueDate } : {}), ...(form.assigneeId ? { assigneeId: form.assigneeId } : {}) });
      notify?.(o('t.created'), 'success');
      setForm({ title: '', priority: 'normal', dueDate: '', assigneeId: '' });
      await load();
    } catch (err) { fail(err); }
  }
  async function toggle(t) {
    try { await api.opsUpdateTask(t.id, { status: t.status === 'open' ? 'done' : 'open' }); await load(); } catch (e) { fail(e); }
  }
  async function assign(t, assigneeId) {
    try { await api.opsUpdateTask(t.id, { assigneeId: assigneeId || null }); await load(); } catch (e) { fail(e); }
  }

  return (
    <>
      {!canOps && <p className="dx-note">{o('o.readonly')}</p>}
      <label className="kn-check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> {c('t.mine')}</label>
      <div className="hs-table dx-card">
        {tasks.length === 0 ? <p className="hs-empty">{o('t.empty')}</p> : (
          <table>
            <tbody>
              {tasks.map((t) => (
                <Fragment key={t.id}>
                  <tr className="hs-row--plain">
                    <td>
                      <strong className={t.status === 'done' ? 'op-done' : ''}>{t.title}</strong>
                      <div className="dx-sub">
                        {o(`t.p.${t.priority}`)}{t.dueDate ? ` · ${fmt(t.dueDate)}` : ''} · {o('t.by', { who: t.createdBy === 'agent' ? o('t.agent') : t.createdBy ?? '' })}
                      </div>
                    </td>
                    <td>
                      {canOps ? (
                        <select className="op-num" style={{ width: 'auto', maxWidth: 170 }} aria-label={c('t.assignee')} value={t.assignee?.id ?? ''} onChange={(e) => assign(t, e.target.value)}>
                          <option value="">{c('t.nobody')}</option>
                          {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === user?.id ? ' ★' : ''}</option>)}
                        </select>
                      ) : <span className="dx-sub">{t.assignee?.name ?? c('t.nobody')}</span>}
                    </td>
                    <td><span className={`hs-st ${t.status === 'open' ? 'hs-st--running' : 'hs-st--completed'}`}>{o(`t.${t.status}`)}</span></td>
                    <td>
                      <div className="hs-acts">
                        <button className="hs-btn" onClick={() => setOpen(open === t.id ? null : t.id)}>{open === t.id ? c('t.hideComments') : c('t.comments', { n: t.comments })}</button>
                        {canOps && <button className="hs-btn" onClick={() => toggle(t)}>{t.status === 'open' ? o('t.markDone') : o('t.reopen')}</button>}
                      </div>
                    </td>
                  </tr>
                  {open === t.id && <tr className="hs-row--plain"><td colSpan={4}><Comments entityType="task" entityId={t.id} notify={notify} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {canOps && (
        <form className="hs-table dx-card kn-form" onSubmit={add}>
          <h3>{o('t.add')}</h3>
          <input required minLength={3} maxLength={140} placeholder={o('t.title')} aria-label={o('t.title')} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <div className="kn-row">
            <select aria-label={o('t.priority')} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {['low', 'normal', 'high'].map((p) => <option key={p} value={p}>{o(`t.p.${p}`)}</option>)}
            </select>
            <select aria-label={c('t.assignee')} value={form.assigneeId} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })}>
              <option value="">{c('t.assignee')}: {c('t.nobody')}</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="date" aria-label={o('t.due')} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            <button className="hs-btn hs-btn--primary">{o('t.create')}</button>
          </div>
        </form>
      )}
    </>
  );
}

function Integrations({ o, canKeys, notify, fail }) {
  const [list, setList] = useState([]);
  const [f, setF] = useState({ name: '', baseUrl: '', service: '', headerName: 'Authorization' });
  const [path, setPath] = useState({});
  const [result, setResult] = useState({});
  const [deliveries, setDeliveries] = useState([]);
  const load = useCallback(async () => { try { setList((await api.opsIntegrations()).data); setDeliveries((await api.opsDeliveries()).data); } catch (e) { fail(e); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => { load(); }, [load]);

  async function add(e) {
    e.preventDefault();
    try {
      await api.opsAddIntegration({ name: f.name, baseUrl: f.baseUrl, headerName: f.headerName || 'Authorization', ...(f.service ? { service: f.service } : {}) });
      notify?.(o('n.created'), 'success');
      setF({ name: '', baseUrl: '', service: '', headerName: 'Authorization' });
      await load();
    } catch (err) { fail(err); }
  }
  async function toggleSend(i) {
    if (!i.allowWrite && !window.confirm(o('n.confirmSend'))) return;
    try { await api.opsSetIntegrationWrite(i.id, !i.allowWrite); await load(); } catch (e) { fail(e); }
  }
  async function toggle(i) { try { await api.opsToggleIntegration(i.id, !i.enabled); await load(); } catch (e) { fail(e); } }
  async function remove(i) {
    if (!window.confirm(o('n.confirmDelete'))) return;
    try { await api.opsDeleteIntegration(i.id); await load(); } catch (e) { fail(e); }
  }
  async function test(i) {
    try {
      const r = (await api.opsTestIntegration(i.name, path[i.id] || '/')).data;
      setResult((x) => ({ ...x, [i.id]: o('n.testOk', { s: r.status, t: r.preview }) }));
    } catch (e) { setResult((x) => ({ ...x, [i.id]: e.message })); }
  }

  return (
    <>
      <p className="dx-note">{o('n.rules')}</p>
      {!canKeys && <p className="dx-note">{o('n.readonly')}</p>}
      <div className="hs-table dx-card">
        {list.length === 0 ? <p className="hs-empty">{o('n.empty')}</p> : (
          <table>
            <tbody>
              {list.map((i) => (
                <tr key={i.id} className="hs-row--plain">
                  <td>
                    <strong dir="ltr">{i.name}</strong>
                    <div className="dx-sub" dir="ltr">{i.baseUrl}{i.service ? ` · key: ${i.service}` : ''}</div>
                    {result[i.id] && <div className="dx-sub op-result" dir="auto">{result[i.id]}</div>}
                  </td>
                  <td>
                    <span className={`hs-st ${i.enabled ? 'hs-st--completed' : 'hs-st--failed'}`}>{i.enabled ? o('n.on') : o('n.off')}</span>{' '}
                    <span className={`hs-st ${i.allowWrite ? 'hs-st--awaiting_approval' : 'hs-st--completed'}`}>{i.allowWrite ? o('n.canSend') : o('n.readOnlyBadge')}</span>
                  </td>
                  <td>
                    {canKeys && (
                      <div className="hs-acts">
                        <input className="op-path" dir="ltr" placeholder={o('n.testPath')} aria-label={o('n.testPath')} value={path[i.id] ?? ''} onChange={(e) => setPath({ ...path, [i.id]: e.target.value })} />
                        <button className="hs-btn" onClick={() => test(i)}>{o('n.test')}</button>
                        <button className="hs-btn" onClick={() => toggle(i)}>{i.enabled ? o('n.turnOff') : o('n.turnOn')}</button>
                        <button className="hs-btn" onClick={() => toggleSend(i)}>{i.allowWrite ? o('n.blockSend') : o('n.allowSend')}</button>
                        <button className="hs-btn" onClick={() => remove(i)}>{o('n.delete')}</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <h3 className="op-h3">{o('n.deliveries')}</h3>
      <p className="dx-note">{o('n.sendRules')}</p>
      <div className="hs-table dx-card">
        {deliveries.length === 0 ? <p className="hs-empty">{o('n.noDeliveries')}</p> : (
          <table>
            <thead><tr><th>{o('n.dSystem')}</th><th>{o('n.dEvent')}</th><th>{o('n.dResult')}</th><th>{o('n.dWhen')}</th></tr></thead>
            <tbody>
              {deliveries.map((x) => (
                <tr key={x.id} className="hs-row--plain">
                  <td dir="ltr">{x.integration}</td>
                  <td dir="ltr">{x.event}</td>
                  <td>
                    <span className={`hs-st ${x.status === 'sent' ? 'hs-st--completed' : 'hs-st--failed'}`}>{x.status === 'sent' ? o('n.sent') : o('n.failed')}</span>
                    <div className="dx-sub" dir="auto">{x.httpStatus ? `HTTP ${x.httpStatus} · ` : ''}{o('n.tries', { n: x.attempts })}{x.error ? ` · ${x.error}` : ''}</div>
                  </td>
                  <td className="dx-sub" dir="ltr">{new Date(x.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {canKeys && (
        <form className="hs-table dx-card kn-form" onSubmit={add}>
          <h3>{o('n.add')}</h3>
          <div className="kn-row">
            <input required dir="ltr" pattern="[a-z0-9][a-z0-9_\-]{1,39}" placeholder={o('n.name')} aria-label={o('n.name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            <input required dir="ltr" className="kn-q" placeholder={o('n.url')} aria-label={o('n.url')} value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} />
          </div>
          <div className="kn-row">
            <input dir="ltr" placeholder={o('n.service')} aria-label={o('n.service')} value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} />
            <input dir="ltr" placeholder={o('n.header')} aria-label={o('n.header')} value={f.headerName} onChange={(e) => setF({ ...f, headerName: e.target.value })} />
            <button className="hs-btn hs-btn--primary">{o('n.create')}</button>
          </div>
        </form>
      )}
    </>
  );
}