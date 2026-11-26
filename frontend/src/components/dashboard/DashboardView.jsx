import { nf } from '../../format.js';
import { timeAgo } from '../../approvalText.js';
import { useDash } from './dashText.js';
import { Icon } from './Icon.jsx';
import { PerformanceChart, SuccessRing } from './Charts.jsx';
import ApprovalCenter from './ApprovalCenter.jsx';

const STATUS_ICON = { completed: 'check', failed: 'alert', awaiting_approval: 'clock', running: 'bolt' };

export default function DashboardView({ name, overview, runs, approvals, pendingTotal, apiDown, onViewAll, approvalProps }) {
  const { d, lang } = useDash();

  const done = runs.filter((r) => r.status === 'completed').length;
  const failed = runs.filter((r) => r.status === 'failed').length;
  const rate = done + failed > 0 ? Math.round((done / (done + failed)) * 100) : null;

  const hour = new Date().getHours();
  const greetKey = hour < 12 ? 'greet.morning' : hour < 18 ? 'greet.afternoon' : 'greet.evening';
  const fmt = (n) => (typeof n === 'number' ? nf.format(n) : '-');

  const kpis = [
    { key: 'total', icon: 'bolt', tone: 'indigo', value: fmt(overview?.totalRuns), note: d('kpi.all') },
    { key: 'completed', icon: 'check', tone: 'green', value: fmt(done), note: d('kpi.recent') },
    { key: 'pending', icon: 'clock', tone: 'amber', value: fmt(pendingTotal), note: '' },
    { key: 'failed', icon: 'alert', tone: 'red', value: fmt(failed), note: d('kpi.recent') },
  ];

  const statusLabel = (st) => {
    const label = d(`status.${st}`);
    return label.startsWith('status.') ? st : label;
  };

  return (
    <>
      <div className="dx-greeting">
        <h1>{d(greetKey, { name })}</h1>
        <p>{d('greet.sub')}</p>
      </div>

      <div className="dx-kpis">
        {kpis.map((k) => (
          <div key={k.key} className={`dx-kpi dx-kpi--${k.tone}`}>
            <span className="dx-kpi__ico"><Icon name={k.icon} size={24} /></span>
            <div>
              <div className="dx-kpi__label">{d(`kpi.${k.key}`)}</div>
              <div className="dx-kpi__value">{k.value}</div>
              {k.note && <div className="dx-sub">{k.note}</div>}
            </div>
          </div>
        ))}
      </div>

      <div className="dx-row dx-row--charts">
        <section className="dx-card">
          <header className="dx-card__head"><div><h2>{d('chart.title')}</h2><p>{d('chart.sub')}</p></div></header>
          <PerformanceChart runs={runs} />
        </section>
        <section className="dx-card dx-card--center">
          <header className="dx-card__head"><div><h2>{d('rate.title')}</h2></div></header>
          <SuccessRing rate={rate} />
          <p className="dx-sub">{rate === null ? d('rate.none') : d('rate.note')}</p>
        </section>
      </div>

      <ApprovalCenter items={approvals} limit={5} onViewAll={onViewAll} {...approvalProps} />

      <div className="dx-row dx-row--bottom">
        <section className="dx-card">
          <header className="dx-card__head"><div><h2>{d('recent.title')}</h2></div></header>
          {runs.length === 0 ? (
            <p className="dx-empty">{d('recent.empty')}</p>
          ) : (
            <ul className="dx-recent">
              {runs.slice(0, 5).map((r) => (
                <li key={r.id}>
                  <span className={`dx-recent__ico dx-recent__ico--${r.status}`}><Icon name={STATUS_ICON[r.status] ?? 'bolt'} size={18} /></span>
                  <div className="dx-recent__text">
                    <div dir="auto">{r.prompt}</div>
                    <div className="dx-sub">{timeAgo(r.createdAt ?? r.created_at ?? r.startedAt, lang)}</div>
                  </div>
                  <span className={`dx-pill dx-pill--${r.status}`}>{statusLabel(r.status)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dx-card">
          <header className="dx-card__head"><div><h2>{d('sys.title')}</h2></div></header>
          <div className={`dx-status ${apiDown ? 'is-down' : 'is-ok'}`}>
            <span className="dx-status__ico"><Icon name={apiDown ? 'alert' : 'check'} size={26} /></span>
            <strong>{apiDown ? d('sys.down') : d('sys.ok')}</strong>
          </div>
          <div className="dx-tiles">
            {['sys.api', 'sys.db'].map((k) => (
              <div key={k} className="dx-tile">
                <strong>{d(k)}</strong>
                <span className={apiDown ? 'dx-bad' : 'dx-good'}>{apiDown ? d('sys.unreachable') : d('sys.healthy')}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
