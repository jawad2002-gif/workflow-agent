import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';
import { useLive } from '../../live.js';
import Comments from '../collab/Comments.jsx';
import { useAgentText } from '../dashboard/agentText.js';
import { useHistoryText, fmtMs } from './historyText.js';
import './history.css';

const STATUSES = ['running', 'awaiting_approval', 'completed', 'failed', 'rejected'];
const FILTERS = {
  all: () => true,
  people: (e) => e.actorType === 'user',
  agents: (e) => e.kind === 'agent',
  tools: (e) => e.kind === 'tool',
  approvals: (e) => e.kind === 'approval' || Boolean(e.approvalId),
  problems: (e) => e.isError || e.key === 'approval.rejected',
};

function download(name, mime, text) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
// A cell starting with = + - @ could run as a formula in a spreadsheet, so it gets a leading '.
const csvCell = (v) => {
  let t = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return `"${t.replaceAll('"', '""')}"`;
};

export default function History({ runId, onSelect }) {
  return runId ? <Detail id={runId} onBack={() => onSelect(null)} /> : <List onSelect={onSelect} />;
}

function List({ onSelect }) {
  const { h, locale } = useHistoryText();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  useLive(() => setTick((x) => x + 1), { filter: (m) => m.type === 'run' || m.type === 'audit' });

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ page, limit: 15 });
        if (q.trim()) params.set('q', q.trim());
        if (status) params.set('status', status);
        setRes(await api.history(params.toString()));
        setError(false);
      } catch {
        setError(true);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q, status, page, tick]);

  const rows = res?.data ?? [];
  const pages = res?.pagination?.totalPages ?? 1;

  return (
    <section className="hs">
      <header>
        <h2>{h('h.title')}</h2>
        <p className="dx-sub">{h('h.sub')}</p>
      </header>
      <div className="hs-bar dx-card">
        <input value={q} placeholder={h('h.search')} aria-label={h('h.search')} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select value={status} aria-label={h('h.status')} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{h('h.allStatus')}</option>
          {STATUSES.map((s) => <option key={s} value={s}>{h(`status.${s}`)}</option>)}
        </select>
      </div>
      <div className="hs-table dx-card">
        {error && <p className="hs-empty">{h('h.empty')}</p>}
        {!error && rows.length === 0 && <p className="hs-empty">{h('h.empty')}</p>}
        {rows.length > 0 && (
          <table>
            <thead>
              <tr><th>{h('h.when')}</th><th>{h('h.by')}</th><th>{h('h.request')}</th><th>{h('h.status')}</th><th>{h('h.steps')}</th><th>{h('h.approvals')}</th><th>{h('h.errors')}</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => onSelect(r.id)}>
                  <td data-label={h('h.when')} className="hs-nowrap">{new Date(r.createdAt).toLocaleString(locale)}</td>
                  <td data-label={h('h.by')} dir="ltr">{r.startedBy ?? h('h.unknown')}</td>
                  <td data-label={h('h.request')} className="hs-req" dir="auto">
                    {r.workflowName && <span className="hs-wf">{r.workflowName} v{r.workflowVersion}</span>} {r.prompt}
                  </td>
                  <td data-label={h('h.status')}><span className={`hs-st hs-st--${r.status}`}>{h(`status.${r.status}`)}</span></td>
                  <td data-label={h('h.steps')}>{r.stepCount}</td>
                  <td data-label={h('h.approvals')}>{r.approvalCount}{r.pendingApprovals > 0 && <span className="hs-pending"> ({r.pendingApprovals})</span>}</td>
                  <td data-label={h('h.errors')} className={r.errorCount ? 'hs-bad' : ''}>{r.errorCount}</td>
                  <td><button type="button" className="hs-btn" onClick={(e) => { e.stopPropagation(); onSelect(r.id); }}>{h('h.open')}</button></td>
                </tr>
              ))}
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

function Detail({ id, onBack }) {
  const { h, locale } = useHistoryText();
  const { a } = useAgentText();
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState('all');
  const [tick, setTick] = useState(0);
  useLive(() => setTick((x) => x + 1), { filter: (m) => (m.type === 'run' && m.runId === id) || m.type === 'audit' });

  // Reload every few seconds while the run is still going.
  useEffect(() => {
    let stop = false;
    let timer;
    const load = async () => {
      try {
        const r = await api.historyRun(id);
        if (stop) return;
        setData(r.data);
        setError(false);
        if (['running', 'awaiting_approval'].includes(r.data.run.status)) timer = setTimeout(load, 3000);
      } catch {
        if (!stop) setError(true);
      }
    };
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id, tick]);

  const start = data ? new Date(data.run.startedAt).getTime() : 0;
  const actorName = (e) => {
    if (e.actorType === 'agent') return a(`agent.${e.actor}`);
    if (e.actor === 'policy:auto') return h('tl.auto');
    if (e.actorType === 'system' && !e.actor) return h('tl.system');
    if (e.actor === 'risk') return a('agent.risk');
    return e.actor ?? h('h.unknown');
  };
  const describe = (e) => {
    const d = e.data ?? {};
    const k = e.key;
    if (k === 'run.started') return d.workflow ? h('tl.run.workflow', { workflow: d.workflow, version: d.version }) : h('tl.run.started');
    if (k.startsWith('event.')) return a(`ev.${k.slice(6)}`, d) === `ev.${k.slice(6)}` ? k.slice(6) : a(`ev.${k.slice(6)}`, d);
    if (k === 'tool.call') return h('tl.tool.call', { tool: d.tool });
    if (k === 'approval.requested') return h('tl.approval.requested', { action: d.action, level: d.level ?? '?', score: d.score ?? '?' });
    if (k === 'approval.approved' || k === 'approval.rejected' || k === 'approval.auto' || k === 'approval.edited') return h(`tl.${k}`, { action: d.action });
    if (k === 'approval.vote') return h('tl.approval.vote', { action: d.action, role: d.role });
    if (k.startsWith('note.')) return h(`tl.${k}`);
    if (k === 'security.injection') return h('tl.security.injection', { tool: d.tool ?? '?' });
    return k;
  };
  const extra = (e) => {
    const d = e.data ?? {};
    const out = [];
    if (e.key === 'tool.call') {
      out.push(<span key="s" className={`hs-chip hs-chip--${d.status}`}>{h(`tool.${d.status}`)}</span>);
      if (d.durationMs != null) out.push(<span key="t" className="hs-chip">{fmtMs(d.durationMs)}</span>);
      if (d.retry) out.push(<span key="r" className="hs-chip hs-chip--retry">{h('tl.retry')}</span>);
      if (e.details?.sources?.length) out.push(<span key="d" className="hs-chip">{h('tl.sources', { list: e.details.sources.join(', ') })}</span>);
    }
    if (e.key === 'approval.requested') {
      if (d.needed) out.push(<span key="n" className="hs-chip">{h('tl.approval.need', { n: d.needed, role: d.minRole })}</span>);
      if (d.auto) out.push(<span key="a" className="hs-chip hs-chip--success">{h('tl.approval.autoApproved')}</span>);
    }
    if (e.key === 'approval.approved' && d.modified) out.push(<span key="m" className="hs-chip hs-chip--retry">{h('tl.modified')}</span>);
    if (e.key === 'approval.rejected' && d.reason) out.push(<span key="r" className="hs-chip">{h('tl.reason', { reason: d.reason })}</span>);
    return out;
  };
  const bodyOf = (e) => {
    if (e.key === 'run.started') return e.details?.input;
    if (e.key.startsWith('note.')) return e.details?.body;
    return null;
  };

  const timeline = useMemo(() => (data ? data.timeline.filter(FILTERS[filter]) : []), [data, filter]);

  function exportJson() {
    download(`run-${id.slice(0, 8)}-history.json`, 'application/json', JSON.stringify(data, null, 2));
  }
  function exportCsv() {
    const head = ['time', 'actor', 'event', 'detail'];
    const lines = data.timeline.map((e) => [e.at, actorName(e), describe(e), JSON.stringify({ ...e.data, ...(e.details ?? {}) })].map(csvCell).join(','));
    download(`run-${id.slice(0, 8)}-history.csv`, 'text/csv;charset=utf-8', `\uFEFF${[head.join(','), ...lines].join('\r\n')}\r\n`);
  }

  if (error && !data) return <section className="hs"><button type="button" className="hs-btn" onClick={onBack}>{h('h.back')}</button><p className="hs-empty">{h('h.empty')}</p></section>;
  if (!data) return <section className="hs"><button type="button" className="hs-btn" onClick={onBack}>{h('h.back')}</button></section>;
  const { run, summary } = data;
  const list = (items) => (items.length ? items.join(', ') : h('sum.none'));

  return (
    <section className="hs">
      <div className="hs-top">
        <button type="button" className="hs-btn" onClick={onBack}>{h('h.back')}</button>
        <div className="hs-top__x">
          <button type="button" className="hs-btn" onClick={exportJson}>{h('x.json')}</button>
          <button type="button" className="hs-btn" onClick={exportCsv}>{h('x.csv')}</button>
        </div>
      </div>

      <div className="hs-head dx-card">
        <div className="hs-head__row">
          <span className={`hs-st hs-st--${run.status}`}>{h(`status.${run.status}`)}</span>
          {run.workflow && <span className="hs-wf">{run.workflow.name} v{run.workflow.version}</span>}
          <span className="dx-sub" dir="ltr">{run.startedBy ?? h('h.unknown')} · {new Date(run.startedAt).toLocaleString(locale)}</span>
        </div>
        <h4>{h('h.input')}</h4>
        <p className="hs-input" dir="auto">{run.input}</p>
        {run.summary && (<><h4>{h('h.outcome')}</h4><p className="hs-input" dir="auto">{run.summary}</p></>)}
      </div>

      <div className="hs-sum">
        <div className="dx-card"><h5>{h('sum.agents')}</h5><p>{list(summary.agents.map((x) => a(`short.${x}`)))}</p></div>
        <div className="dx-card"><h5>{h('sum.tools')}</h5><p>{list(Object.entries(summary.tools).map(([t, n]) => `${t} ×${n}`))}</p></div>
        <div className="dx-card"><h5>{h('sum.data')}</h5><p>{list(summary.dataSources)}</p></div>
        <div className="dx-card"><h5>{h('sum.people')}</h5><p dir="ltr">{list(summary.people)}</p></div>
        <div className="dx-card"><h5>{h('sum.approvals')}</h5><p>{h('sum.appr', summary.approvals)}</p></div>
        <div className="dx-card"><h5>{h('sum.executed')}</h5><p>{h('sum.exec', { drafts: summary.executed.draftsCreated, emails: summary.executed.emailsSent, discounts: summary.executed.discountsIssued })}</p></div>
        <div className="dx-card"><h5>{h('sum.problems')}</h5><p className={summary.errors ? 'hs-bad' : ''}>{h('sum.err', summary)}</p></div>
        <div className="dx-card"><h5>{h('sum.duration')}</h5><p>{fmtMs(summary.durationMs)}</p></div>
      </div>

      <div className="hs-tl dx-card">
        <div className="hs-tl__head">
          <h3>{h('tl.title')}</h3>
          <div className="hs-seg" role="tablist">
            {Object.keys(FILTERS).map((f) => (
              <button key={f} type="button" className={filter === f ? 'is-on' : ''} onClick={() => setFilter(f)}>{h(`f.${f}`)}</button>
            ))}
          </div>
        </div>
        <ol>
          {timeline.map((e) => (
            <li key={e.id} className={`hs-item hs-item--${e.kind} ${e.isError ? 'is-err' : ''}`}>
              <div className="hs-time" dir="ltr">
                {new Date(e.at).toLocaleTimeString(locale, { hour12: false })}
                <small>+{fmtMs(new Date(e.at).getTime() - start)}</small>
              </div>
              <div className="hs-main">
                <div dir="auto"><b>{actorName(e)}</b> {describe(e)}</div>
                {extra(e).length > 0 && <div className="hs-chips">{extra(e)}</div>}
                {bodyOf(e) && <p className="hs-body" dir="auto">{bodyOf(e)}</p>}
                {(e.details?.input || e.details?.payload || e.details?.original) && (
                  <details>
                    <summary>{e.details?.original ? h('tl.original') : h('tl.details')}</summary>
                    <pre dir="ltr">{JSON.stringify(e.details.original ?? { input: e.details.input, output: e.details.output, payload: e.details.payload, riskReasons: e.details.riskReasons }, null, 2)}</pre>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="dx-card" style={{ padding: 14 }}><Comments entityType="run" entityId={id} /></div>
    </section>
  );
}