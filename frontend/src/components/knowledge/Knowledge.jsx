import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { useKnowledgeText } from './knowledgeText.js';
import '../history/history.css';
import './knowledge.css';

const MAX_CHARS = 200000;
const TABS = ['docs', 'memory', 'search'];

export default function Knowledge({ notify }) {
  const { k, locale } = useKnowledgeText();
  const { can } = useAuth();
  const canManage = can('knowledge.manage');
  const [tab, setTab] = useState('docs');
  const fail = (e) => notify?.(e?.message && e.message !== 'NETWORK' ? e.message : k('err.generic'), 'error');
  const fmt = (d) => new Date(d).toLocaleDateString(locale);

  return (
    <section className="hs kn">
      <header>
        <h2>{k('k.title')}</h2>
        <p className="dx-sub">{k('k.sub')}</p>
      </header>
      <div className="kn-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-on' : ''} onClick={() => setTab(t)}>{k(`k.tab.${t}`)}</button>
        ))}
      </div>
      {!canManage && <p className="dx-note">{k('k.readonly')}</p>}
      {tab === 'docs' && <Docs k={k} canManage={canManage} notify={notify} fail={fail} fmt={fmt} />}
      {tab === 'memory' && <Memory k={k} canManage={canManage} notify={notify} fail={fail} fmt={fmt} />}
      {tab === 'search' && <Search k={k} fail={fail} />}
    </section>
  );
}

function Docs({ k, canManage, notify, fail, fmt }) {
  const [docs, setDocs] = useState([]);
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState({ title: '', text: '', format: 'text' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setDocs((await api.knowledgeDocs()).data); } catch (e) { fail(e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { load(); }, [load]);

  async function view(id) {
    if (open === id) { setOpen(null); return; }
    try { setDetail((await api.knowledgeDoc(id)).data); setOpen(id); } catch (e) { fail(e); }
  }
  // PDF, Excel and Word are read by the server; text and CSV are read here in the browser.
  async function uploadBinary(f) {
    setBusy(true);
    try {
      const r = await api.uploadKnowledge(f, form.title.trim() || undefined);
      notify?.(k('k.uploaded', { n: r.data.docs.length, p: r.data.pieces }), 'success');
      setForm({ title: '', text: '', format: 'text' });
      await load();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  function pickFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (/\.(pdf|xlsx|docx)$/i.test(f.name)) { e.target.value = ''; uploadBinary(f); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      if (text.length > MAX_CHARS) { notify?.(k('k.fileTooBig'), 'error'); return; }
      const csv = /\.csv$/i.test(f.name);
      setForm((x) => ({ title: x.title || f.name.replace(/\.[^.]+$/, ''), text, format: csv ? 'csv' : x.format }));
    };
    reader.readAsText(f);
    e.target.value = '';
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.addKnowledgeDoc(form);
      notify?.(k('k.added', { n: r.data.pieces }), 'success');
      setForm({ title: '', text: '', format: 'text' });
      await load();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function remove(id) {
    if (!window.confirm(k('k.confirmDelete'))) return;
    try { await api.deleteKnowledgeDoc(id); notify?.(k('k.removed'), 'success'); if (open === id) setOpen(null); await load(); } catch (e) { fail(e); }
  }

  return (
    <>
      <div className="hs-table dx-card">
        {docs.length === 0 ? <p className="hs-empty">{k('k.docs.empty')}</p> : (
          <table>
            <thead><tr><th>{k('k.col.title')}</th><th>{k('k.col.pieces')}</th><th>{k('k.col.size')}</th><th>{k('k.col.by')}</th><th>{k('k.col.date')}</th><th /></tr></thead>
            <tbody>
              {docs.map((d) => (
                <FragmentRow key={d.id} d={d} k={k} fmt={fmt} canManage={canManage} open={open === d.id} detail={detail} onView={() => view(d.id)} onDelete={() => remove(d.id)} />
              ))}
            </tbody>
          </table>
        )}
      </div>
      {canManage && (
        <form className="hs-table dx-card kn-form" onSubmit={save}>
          <h3>{k('k.add')}</h3>
          <input required maxLength={120} placeholder={k('k.docTitle')} aria-label={k('k.docTitle')} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea required rows={7} maxLength={MAX_CHARS} placeholder={k('k.docText')} aria-label={k('k.docText')} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
          <div className="kn-row">
            <label className="hs-btn kn-file">{k('k.file')}<input type="file" accept=".pdf,.xlsx,.docx,.txt,.md,.csv,.json,text/*" onChange={pickFile} hidden /></label>
            <label className="kn-check"><input type="checkbox" checked={form.format === 'csv'} onChange={(e) => setForm({ ...form, format: e.target.checked ? 'csv' : 'text' })} /> {k('k.csv')}</label>
            <button className="hs-btn hs-btn--primary" disabled={busy}>{k('k.save')}</button>
          </div>
          <p className="dx-sub">{k('k.limit')}</p>
        </form>
      )}
    </>
  );
}

function FragmentRow({ d, k, fmt, canManage, open, detail, onView, onDelete }) {
  return (
    <>
      <tr className="hs-row--plain">
        <td><strong>{d.title}</strong></td>
        <td>{d.chunks}</td>
        <td className="hs-nowrap" dir="ltr">{d.chars.toLocaleString('en')}</td>
        <td dir="ltr">{d.createdBy ?? ''}</td>
        <td className="hs-nowrap">{fmt(d.createdAt)}</td>
        <td><div className="hs-acts">
          <button className="hs-btn" onClick={onView}>{open ? k('k.hide') : k('k.view')}</button>
          {canManage && <button className="hs-btn" onClick={onDelete}>{k('k.delete')}</button>}
        </div></td>
      </tr>
      {open && detail && (
        <tr className="hs-row--plain"><td colSpan={6}>
          {detail.pieces.map((p) => <p key={p.idx} className="kn-piece"><span className="hs-wf">{k('k.pieceNo', { n: p.idx + 1 })}</span> {p.text}</p>)}
        </td></tr>
      )}
    </>
  );
}

function Memory({ k, canManage, notify, fail, fmt }) {
  const [kind, setKind] = useState('');
  const [items, setItems] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setItems((await api.memoryList(kind)).data); } catch (e) { fail(e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  useEffect(() => { load(); }, [load]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try { await api.addMemory(text); setText(''); notify?.(k('k.mem.saved'), 'success'); await load(); } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function remove(id) {
    if (!window.confirm(k('k.confirmDelete'))) return;
    try { await api.deleteMemory(id); await load(); } catch (e) { fail(e); }
  }
  return (
    <>
      <div className="hs-bar dx-card">
        {['', 'note', 'run_summary'].map((f) => (
          <button key={f} type="button" className={`hs-btn ${kind === f ? 'hs-btn--primary' : ''}`} onClick={() => setKind(f)}>{k(`k.mem.filter.${f || 'all'}`)}</button>
        ))}
      </div>
      <div className="hs-table dx-card">
        <p className="dx-sub">{k('k.mem.help')}</p>
        {items.length === 0 ? <p className="hs-empty">{k('k.mem.empty')}</p> : items.map((m) => (
          <div key={m.id} className="kn-mem">
            <div className="kn-mem__head">
              <span className={`hs-wf ${m.kind === 'note' ? '' : 'kn-run'}`}>{k(`k.mem.kind.${m.kind}`)}</span>
              <span className="dx-sub">{fmt(m.createdAt)}</span>
              {canManage && <button className="hs-btn" onClick={() => remove(m.id)}>{k('k.delete')}</button>}
            </div>
            <p className="kn-text">{m.text}</p>
          </div>
        ))}
      </div>
      {canManage && (
        <form className="hs-table dx-card kn-form" onSubmit={save}>
          <h3>{k('k.mem.add')}</h3>
          <textarea required rows={3} maxLength={2000} placeholder={k('k.mem.ph')} aria-label={k('k.mem.add')} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="kn-row"><button className="hs-btn hs-btn--primary" disabled={busy}>{k('k.mem.save')}</button></div>
        </form>
      )}
    </>
  );
}

function Search({ k, fail }) {
  const [q, setQ] = useState('');
  const [where, setWhere] = useState('docs');
  const [res, setRes] = useState(null);
  async function go(e) {
    e.preventDefault();
    try { setRes((await (where === 'docs' ? api.knowledgeSearch(q) : api.memorySearch(q))).data); } catch (err) { fail(err); }
  }
  return (
    <div className="hs-table dx-card">
      <form className="kn-row" onSubmit={go}>
        <input required minLength={2} maxLength={300} className="kn-q" placeholder={k('k.search.ph')} aria-label={k('k.search.ph')} value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={where} aria-label={k('k.search.in')} onChange={(e) => { setWhere(e.target.value); setRes(null); }}>
          <option value="docs">{k('k.search.docs')}</option>
          <option value="memory">{k('k.search.memory')}</option>
        </select>
        <button className="hs-btn hs-btn--primary">{k('k.search.go')}</button>
      </form>
      <p className="dx-sub">{k('k.search.how')}</p>
      {res && res.length === 0 && <p className="hs-empty">{k('k.search.none')}</p>}
      {res?.map((r, i) => (
        <div key={i} className="kn-mem">
          <div className="kn-mem__head">
            <span className="hs-wf">{where === 'docs' ? k('k.from', { t: r.title }) : k(`k.mem.kind.${r.kind}`)}</span>
            {where === 'docs' && <span className="dx-sub">{k('k.pieceNo', { n: r.piece + 1 })}</span>}
            <span className="dx-sub" dir="ltr">{k('k.search.score')} {Math.round(r.score * 100)}%</span>
          </div>
          <p className="kn-text">{r.text}</p>
        </div>
      ))}
    </div>
  );
}