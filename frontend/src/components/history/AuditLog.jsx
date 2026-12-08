import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useHistoryText } from './historyText.js';
import './history.css';

const GROUPS = ['run', 'approval', 'workflow', 'policy', 'security', 'knowledge', 'memory', 'ops', 'notify', 'comment', 'user', 'apikey', 'audit'];
const EMPTY = { q: '', user: '', action: '', from: '', to: '' };

export default function AuditLog({ onOpenRun, notify }) {
  const { h, locale } = useHistoryText();
  const [f, setF] = useState(EMPTY);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [open, setOpen] = useState(null);
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const params = (extra = {}) => {
    const p = new URLSearchParams(extra);
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    return p.toString();
  };

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        setRes(await api.auditSearch(params({ page, limit: 25 })));
      } catch {
        setRes(null);
      }
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, page]);

  async function exportCsv() {
    try {
      const blob = await api.auditCsv(params());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'audit-log.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      notify?.(e.message);
    }
  }

  const rows = res?.data ?? [];
  const pages = res?.pagination?.totalPages ?? 1;
  const label = (code) => {
    const t = h(`act.${code}`);
    return t === `act.${code}` ? code : t;
  };

  return (
    <section className="hs">
      <header>
        <h2>{h('a.title')}</h2>
        <p className="dx-sub">{h('a.sub')}</p>
      </header>
      <div className="hs-bar dx-card">
        <input value={f.q} placeholder={h('a.search')} aria-label={h('a.search')} onChange={(e) => set('q', e.target.value)} />
        <input value={f.user} placeholder={h('a.user')} aria-label={h('a.user')} dir="ltr" onChange={(e) => set('user', e.target.value)} />
        <select value={f.action} aria-label={h('a.group')} onChange={(e) => set('action', e.target.value)}>
          <option value="">{h('a.group')}</option>
          {GROUPS.map((g) => <option key={g} value={g}>{h(`g.${g}`)}</option>)}
        </select>
        <label className="hs-date">{h('a.from')}<input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label className="hs-date">{h('a.to')}<input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
        <button type="button" className="hs-btn" onClick={() => { setF(EMPTY); setPage(1); }}>{h('a.clear')}</button>
        <button type="button" className="hs-btn hs-btn--primary" onClick={exportCsv}>{h('a.export')}</button>
      </div>
      <div className="hs-table dx-card">
        {res && <p className="dx-sub hs-count">{h('a.total', { n: res.pagination.total })}</p>}
        {rows.length === 0 ? (
          <p className="hs-empty">{h('a.empty')}</p>
        ) : (
          <table>
            <thead><tr><th>{h('a.when')}</th><th>{h('a.who')}</th><th>{h('a.action')}</th><th>{h('a.target')}</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => {
                const runId = r.entityType === 'run' ? r.entityId : r.details?.runId;
                return (
                  <tr key={r.id} className="hs-row--plain">
                    <td data-label={h('a.when')} className="hs-nowrap">{new Date(r.createdAt).toLocaleString(locale)}</td>
                    <td data-label={h('a.who')} dir="ltr">{r.userEmail ?? h('a.system')}</td>
                    <td data-label={h('a.action')}>
                      {label(r.action)}
                      {open === r.id && <pre dir="ltr" className="hs-pre">{JSON.stringify(r.details, null, 2)}</pre>}
                    </td>
                    <td data-label={h('a.target')} dir="ltr">{r.entityType} {r.entityId ? String(r.entityId).slice(0, 8) : ''}</td>
                    <td className="hs-acts">
                      <button type="button" className="hs-btn" onClick={() => setOpen(open === r.id ? null : r.id)}>{h('a.details')}</button>
                      {runId && <button type="button" className="hs-btn" onClick={() => onOpenRun(runId)}>{h('a.viewRun')}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {pages > 1 && (
          <div className="hs-pager">
            <button type="button" className="hs-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>{h('h.prev')}</button>
            <span>{h('h.page', { p: page, n: pages })}</span>
            <button type="button" className="hs-btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>{h('h.next')}</button>
          </div>
        )}
      </div>
    </section>
  );
}