import { nf } from '../../format.js';
import { timeAgo } from '../../approvalText.js';
import { useDash } from './dashText.js';
import { Icon, Badge } from './Icon.jsx';
import { PerformanceChart, SuccessRing, Sparkline, Bars, AreaLine } from './Charts.jsx';
import ApprovalCenter, { matchesApproval } from './ApprovalCenter.jsx';

const RUN_ICON = { completed: 'check', failed: 'x', awaiting_approval: 'clock', running: 'bolt' };

const sum = (rows, key) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
const rateOf = (rows) => {
  const done = sum(rows, 'completed');
  const finished = done + sum(rows, 'failed');
  return finished ? (done / finished) * 100 : null;
};

// Change between the last 7 days and the 7 days before. Returns null when there is nothing to compare.
function weekChange(daily, key) {
  if (daily.length < 14) return null;
  const now = sum(daily.slice(-7), key);
  const before = sum(daily.slice(-14, -7), key);
  if (now === 0 && before === 0) return null;
  if (before === 0) return { kind: 'count', value: now };
  return { kind: 'pct', value: ((now - before) / before) * 100 };
}

function Delta({ change, big = false }) {
  const { d } = useDash();
  if (!change) return <div className={`dx-delta dx-delta--none ${big ? 'dx-delta--big' : ''}`}>{d('kpi.vsWeek')}: -</div>;
  const up = change.value >= 0;
  // Numbers are wrapped in an LTR span so signs and % stay in place in Arabic.
  const num = (v) => <span dir="ltr">{v}</span>;
  let text;
  if (change.kind === 'count') text = <>{num(`+${nf.format(change.value)}`)} {d('kpi.thisWeek', { n: '' }).trim()}</>;
  else if (change.kind === 'pts') text = <>{num(`${up ? '+' : ''}${change.value.toFixed(1)}`)} {d('unit.pts')}</>;
  else text = num(`${up ? '+' : ''}${change.value.toFixed(1)}%`);
  return (
    <div className={`dx-delta ${up ? 'dx-up' : 'dx-down'} ${big ? 'dx-delta--big' : ''}`} title={d('kpi.vsWeek')}>
      {up ? '↑' : '↓'} {text}
    </div>
  );
}

function formatSeconds(sec, d) {
  if (sec === null || sec === undefined) return null;
  if (sec < 60) return `${Math.round(sec)}${d('unit.s')}`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}${d('unit.m')} ${Math.round(sec % 60)}${d('unit.s')}`;
  return `${Math.floor(m / 60)}${d('unit.h')} ${m % 60}${d('unit.m')}`;
}

export default function DashboardView({
  action,
  name,
  runs,
  approvals,
  pendingTotal,
  analytics,
  apiDown,
  checkedAt,
  query,
  onViewApprovals,
  onViewWorkflows,
  onViewAnalytics,
  approvalProps,
}) {
  const { d, lang } = useDash();
  const daily = analytics?.daily ?? [];
  const totals = analytics?.runs ?? {};
  const q = query.trim().toLowerCase();

  const hour = new Date().getHours();
  const greetKey = hour < 12 ? 'greet.morning' : hour < 18 ? 'greet.afternoon' : 'greet.evening';
  const fmt = (n) => (typeof n === 'number' ? nf.format(n) : '-');
  const last14 = (key) => {
    const rows = daily.slice(-14);
    return rows.length ? rows.map((r) => r[key] ?? 0) : [0, 0];
  };

  const kpis = [
    { key: 'total', tone: 'indigo', icon: <Icon name="bolt" size={26} />, value: totals.total, spark: last14('runs'), color: '#5a4be3', change: weekChange(daily, 'runs') },
    { key: 'completed', tone: 'green', icon: <Badge name="check" color="#14a06c" />, value: totals.completed, spark: last14('completed'), color: '#14a06c', change: weekChange(daily, 'completed') },
    { key: 'pending', tone: 'amber', icon: <Badge name="clock" color="#f08a1c" />, value: pendingTotal, spark: last14('requested'), color: '#f08a1c', change: weekChange(daily, 'requested') },
    { key: 'failed', tone: 'red', icon: <Badge name="alert" color="#e5333f" />, value: totals.failed, spark: last14('failed'), color: '#e5333f', change: weekChange(daily, 'failed') },
  ];

  // Success rate (all time) and its change in points, last 7 days vs the 7 before.
  const finished = (totals.completed ?? 0) + (totals.failed ?? 0);
  const rate = finished ? Math.round((totals.completed / finished) * 100) : null;
  const rNow = rateOf(daily.slice(-7));
  const rBefore = daily.length >= 14 ? rateOf(daily.slice(-14, -7)) : null;
  const rateChange = rNow !== null && rBefore !== null ? { kind: 'pts', value: rNow - rBefore } : null;

  const emails = analytics?.emailsPerDay ?? [];
  const emailTotal = sum(emails, 'sent');
  const emailChange = weekChange(emails, 'sent');
  const decision = formatSeconds(analytics?.approvals?.medianDecisionSeconds, d);

  const pendingRows = approvals.filter((a) => matchesApproval(a, q, d));
  const runRows = q ? runs.filter((r) => r.prompt?.toLowerCase().includes(q)) : runs;

  const statusLabel = (st) => {
    const label = d(`status.${st}`);
    return label.startsWith('status.') ? st : label;
  };

  let insight;
  if (rateChange && Math.abs(rateChange.value) >= 0.1) {
    insight = d(rateChange.value > 0 ? 'ins.up' : 'ins.down', { n: Math.abs(rateChange.value).toFixed(1) });
  } else if (rateChange) insight = d('ins.flat');
  else if (pendingTotal > 0) insight = d('ins.pending', { n: pendingTotal });
  else if (runs.length === 0) insight = d('ins.none');
  else insight = d('ins.flat');

  const provider = runs[0]?.provider;
  const tiles = [
    { key: 'api', icon: 'server', label: d('sys.api'), value: apiDown ? d('sys.unreachable') : d('sys.healthy'), ok: !apiDown },
    { key: 'db', icon: 'db', label: d('sys.db'), value: apiDown ? d('sys.unreachable') : d('sys.healthy'), ok: !apiDown },
    { key: 'model', icon: 'cpu', label: d('sys.model'), value: provider ? d(`sys.${provider}`) : d('sys.idle'), ok: !apiDown },
    { key: 'queue', icon: 'queue', label: d('sys.queue'), value: d('sys.waiting', { n: pendingTotal }), ok: !apiDown },
  ];

  return (
    <>
      <div className="dx-hello">
        <div className="dx-greeting">
          <h1>
            {d(greetKey, { name })} <span aria-hidden="true">👋</span>
          </h1>
          <p>{d('greet.sub')}</p>
        </div>
        {action}
      </div>

      <section className="dx-kpis">
        {kpis.map((k) => (
          <div key={k.key} className={`dx-card dx-kpi dx-kpi--${k.tone}`}>
            <span className="dx-kpi__ico">{k.icon}</span>
            <div className="dx-kpi__text">
              <div className="dx-kpi__label">{d(`kpi.${k.key}`)}</div>
              <div className="dx-kpi__value">{fmt(k.value)}</div>
              <Delta change={k.change} />
            </div>
            <Sparkline values={k.spark} color={k.color} />
          </div>
        ))}
      </section>

      <section className="dx-row2">
        <div className="dx-card dx-perfcard">
          <div className="dx-ctitle">
            <span className="dx-ctitle__ico dx-ctitle__ico--plain"><Icon name="chart" size={20} filled /></span>
            <h2>{d('chart.title')}</h2>
            <ul className="dx-legend">
              <li><i style={{ background: '#14a06c' }} />{d('chart.success')}</li>
              <li><i style={{ background: '#5a4be3' }} />{d('chart.approval')}</li>
            </ul>
          </div>
          <PerformanceChart daily={daily} />
        </div>

        <div className="dx-card dx-mini">
          <div className="dx-ctitle">
            <span className="dx-ctitle__ico dx-tone-indigo"><Icon name="robot" size={19} /></span>
            <h2>{d('rate.title')}</h2>
          </div>
          <SuccessRing rate={rate}>{rateChange ? <Delta change={rateChange} /> : <span className="dx-sub">{rate === null ? d('rate.none') : ''}</span>}</SuccessRing>
        </div>

        <div className="dx-card dx-mini">
          <div className="dx-ctitle">
            <span className="dx-ctitle__ico dx-tone-green"><Icon name="mail" size={19} /></span>
            <h2>{d('emails.title')}</h2>
          </div>
          <div className="dx-mini__big">{fmt(emailTotal)}</div>
          {emailChange ? <Delta change={emailChange} big /> : <div className="dx-mini__sub">{d('emails.sub')}</div>}
          <Bars values={emails.slice(-9).map((e) => e.sent)} />
        </div>

        <div className="dx-card dx-mini dx-mini--line">
          <div className="dx-ctitle">
            <span className="dx-ctitle__ico dx-tone-amber"><Icon name="timer" size={19} /></span>
            <h2>{d('decision.title')}</h2>
          </div>
          <div className="dx-mini__big">{decision ?? '-'}</div>
          <div className="dx-mini__sub">{decision ? d('decision.sub') : d('decision.none')}</div>
          <AreaLine values={daily.slice(-14).map((r) => r.avgDecisionSeconds)} />
        </div>
      </section>

      <ApprovalCenter items={pendingRows} total={pendingTotal} limit={3} filtered={Boolean(q)} onViewAll={onViewApprovals} highlightFirst {...approvalProps} />

      <section className="dx-row4">
        <div className="dx-card dx-recent">
          <div className="dx-rhead">
            <h2>{d('recent.title')}</h2>
            <button type="button" className="dx-viewall" onClick={onViewWorkflows}>
              {d('recent.viewAll')} <Icon name="arrow" size={16} />
            </button>
          </div>
          {runRows.length === 0 ? (
            <p className="dx-empty">{q ? d('recent.noMatch') : d('recent.empty')}</p>
          ) : (
            <ul>
              {runRows.slice(0, 3).map((r) => (
                <li key={r.id}>
                  <span className={`dx-recent__ico dx-st--${r.status}`}><Icon name={RUN_ICON[r.status] ?? 'bolt'} size={20} /></span>
                  <div className="dx-recent__text">
                    <b dir="auto">{r.prompt}</b>
                    <small>
                      <span className={r.status === 'failed' ? 'dx-down' : ''}>{statusLabel(r.status)}</span> • {timeAgo(r.createdAt, lang)}
                    </small>
                  </div>
                  <span className={`dx-pill dx-pill--${r.status}`}>{statusLabel(r.status)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="dx-card dx-sys">
          <h2>{d('sys.title')}</h2>
          <div className={`dx-sys__head ${apiDown ? 'is-down' : 'is-ok'}`}>
            <span className="dx-sys__ring">
              <span><Icon name={apiDown ? 'x' : 'check'} size={30} stroke={3} /></span>
            </span>
            <div>
              <b>{apiDown ? d('sys.down') : d('sys.ok')}</b>
              {checkedAt && <small>{d('sys.checked', { when: timeAgo(checkedAt, lang) })}</small>}
            </div>
          </div>
          <div className="dx-tiles">
            {tiles.map((t) => (
              <div key={t.key} className="dx-tile">
                <Icon name={t.icon} size={22} />
                <strong>{t.label}</strong>
                <small className={t.ok ? 'dx-good' : 'dx-bad'}>{t.value}</small>
              </div>
            ))}
          </div>
        </div>

        <div className="dx-insights">
          <svg className="dx-insights__line" viewBox="0 0 230 120" fill="none" aria-hidden="true">
            <path d="M0 110 C40 105 60 70 95 72 S140 60 160 40 S195 22 215 6" stroke="#6f8cff" strokeWidth="2.5" strokeLinecap="round" />
            <path d="m204 4 13 1-4 12" stroke="#6f8cff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h2><span className="dx-spark-ico"><Icon name="sparkle" size={24} filled /></span>{d('ins.title')}</h2>
          <p>{insight}</p>
          <button type="button" className="dx-btn-white" onClick={onViewAnalytics}>
            {d('ins.btn')} <Icon name="arrow" size={16} />
          </button>
          <div className="dx-insights__bars" aria-hidden="true">
            {[28, 42, 58, 76, 96, 108, 124].map((h) => <i key={h} style={{ height: h }} />)}
          </div>
        </div>
      </section>
    </>
  );
}
