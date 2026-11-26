import { useDash } from './dashText.js';

const created = (r) => r.createdAt ?? r.created_at ?? r.startedAt ?? r.started_at;

function lastDays(n) {
  const now = new Date();
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) out.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
  return out;
}
const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function PerformanceChart({ runs }) {
  const { d, lang } = useDash();
  const days = lastDays(7).map((day) => {
    const mine = runs.filter((r) => {
      const t = created(r);
      return t && sameDay(new Date(t), day);
    });
    const completed = mine.filter((r) => r.status === 'completed').length;
    const failed = mine.filter((r) => r.status === 'failed').length;
    return { day, completed, failed, other: mine.length - completed - failed };
  });
  const max = Math.max(1, ...days.map((x) => x.completed + x.failed + x.other));
  const total = days.reduce((n, x) => n + x.completed + x.failed + x.other, 0);
  const H = 120;

  return (
    <div className="dx-chart">
      {total === 0 ? (
        <p className="dx-empty">{d('chart.empty')}</p>
      ) : (
        <svg viewBox="0 0 420 160" role="img" aria-label={d('chart.title')}>
          {days.map((x, i) => {
            const cx = i * 60 + 30;
            let y = 130;
            const seg = (n, cls) => {
              const h = (n / max) * H;
              y -= h;
              return n > 0 ? <rect key={cls} className={cls} x={cx - 14} y={y} width="28" height={h} rx="4" /> : null;
            };
            return (
              <g key={i}>
                {seg(x.completed, 'dx-bar dx-bar--ok')}
                {seg(x.failed, 'dx-bar dx-bar--bad')}
                {seg(x.other, 'dx-bar dx-bar--other')}
                <text x={cx} y="150" textAnchor="middle" className="dx-axis">
                  {x.day.toLocaleDateString(lang === 'ar' ? 'ar' : 'en', { weekday: 'short' })}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      <ul className="dx-legend">
        <li><i className="dx-dot dx-dot--ok" />{d('chart.completed')}</li>
        <li><i className="dx-dot dx-dot--bad" />{d('chart.failed')}</li>
        <li><i className="dx-dot dx-dot--other" />{d('chart.other')}</li>
      </ul>
    </div>
  );
}

export function SuccessRing({ rate }) {
  const { d } = useDash();
  const r = 52;
  const c = 2 * Math.PI * r;
  const pct = rate ?? 0;
  return (
    <div className="dx-ring">
      <svg viewBox="0 0 140 140" role="img" aria-label={`${d('rate.title')}: ${rate ?? '-'}%`}>
        <circle cx="70" cy="70" r={r} className="dx-ring__bg" />
        {rate !== null && (
          <circle
            cx="70"
            cy="70"
            r={r}
            className="dx-ring__fg"
            strokeDasharray={c}
            strokeDashoffset={c - (c * pct) / 100}
            transform="rotate(-90 70 70)"
          />
        )}
      </svg>
      <div className="dx-ring__value">{rate === null ? '-' : `${rate}%`}</div>
    </div>
  );
}
