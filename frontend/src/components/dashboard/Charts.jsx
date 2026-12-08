import { useId } from 'react';
import { useDash } from './dashText.js';

const safeId = (id) => `dx${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

// Smooth curve through points (horizontal-tangent cubic segments).
function curve(pts) {
  if (pts.length === 0) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i += 1) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  return d;
}

// Small trend line in the corner of a KPI card.
export function Sparkline({ values, color }) {
  const id = safeId(useId());
  const W = 200;
  const H = 60;
  if (values.length < 2) values = [values[0] ?? 0, values[0] ?? 0];
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const flat = max === min;
  const pts = values.map((v, i) => [(i * W) / Math.max(values.length - 1, 1), flat ? H - 14 : H - 4 - ((v - min) / span) * (H - 10)]);
  const line = curve(pts);
  return (
    <svg className="dx-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".25" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${W},${H} L0,${H}Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// Rolling 7-day rate for each day: share of finished runs that completed, and share of decisions that were approvals.
export function rollingRates(daily, window = 7) {
  return daily.map((_, i) => {
    const slice = daily.slice(Math.max(0, i - window + 1), i + 1);
    const sum = (k) => slice.reduce((n, x) => n + (x[k] ?? 0), 0);
    const finished = sum('completed') + sum('failed');
    const decided = sum('approved') + sum('rejected');
    return {
      success: finished ? (sum('completed') / finished) * 100 : null,
      approval: decided ? (sum('approved') / decided) * 100 : null,
    };
  });
}

export function PerformanceChart({ daily }) {
  const { d, lang } = useDash();
  const ids = safeId(useId());
  const rates = rollingRates(daily);
  const L = 48;
  const R = 530;
  const T = 8;
  const B = 164;
  const n = daily.length;
  const x = (i) => L + (i * (R - L)) / Math.max(n - 1, 1);
  const y = (v) => B - (v / 100) * (B - T);
  const series = (key) => rates.map((r, i) => (r[key] === null ? null : [x(i), y(r[key])])).filter(Boolean);
  const succ = series('success');
  const appr = series('approval');
  const area = (pts) => (pts.length ? `${curve(pts)} L${pts[pts.length - 1][0]},${B} L${pts[0][0]},${B}Z` : '');
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : 'en';
  const label = (day) => new Date(`${day}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  const ticks = n ? [0, Math.round((n - 1) * 0.2), Math.round((n - 1) * 0.45), Math.round((n - 1) * 0.7), n - 1] : [];
  const empty = succ.length === 0 && appr.length === 0;

  return (
    <div className="dx-perf">
      <svg viewBox="0 0 560 196" role="img" aria-label={d('chart.title')} direction="ltr" style={{ direction: 'ltr' }}>
        <defs>
          <linearGradient id={`${ids}a`} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#6b5cf0" stopOpacity=".32" />
            <stop offset="1" stopColor="#6b5cf0" stopOpacity=".04" />
          </linearGradient>
          <linearGradient id={`${ids}s`} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#14a06c" stopOpacity=".18" />
            <stop offset="1" stopColor="#14a06c" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={L} x2={R} y1={y(v)} y2={y(v)} className="dx-grid" />
            <text x={L - 12} y={y(v) + 4} textAnchor="end" className="dx-axis">{v}%</text>
          </g>
        ))}
        {[0, 1, 2, 3, 4, 5, 6].map((i) => {
          const xx = L + (i * (R - L)) / 6;
          return <line key={i} x1={xx} x2={xx} y1={T} y2={B} className="dx-grid" />;
        })}
        {succ.length > 0 && <path d={area(succ)} fill={`url(#${ids}s)`} />}
        {appr.length > 0 && <path d={area(appr)} fill={`url(#${ids}a)`} />}
        {succ.length > 0 && <path d={curve(succ)} fill="none" stroke="#2fbf86" strokeWidth="2.2" />}
        {appr.length > 0 && <path d={curve(appr)} fill="none" stroke="#5a4be3" strokeWidth="2.2" />}
        {succ.length > 0 && <circle cx={succ.at(-1)[0]} cy={succ.at(-1)[1]} r="3" fill="#14a06c" />}
        {appr.length > 0 && <circle cx={appr.at(-1)[0]} cy={appr.at(-1)[1]} r="3" fill="#5a4be3" />}
        {[...new Set(ticks)].map((i) => (
          <text key={i} x={x(i)} y={B + 24} textAnchor="middle" className="dx-axis dx-axis--x">{label(daily[i].day)}</text>
        ))}
        {empty && (
          <text x={(L + R) / 2} y={(T + B) / 2} textAnchor="middle" className="dx-axis">{d('chart.none')}</text>
        )}
      </svg>
    </div>
  );
}

export function SuccessRing({ rate, children }) {
  const { d } = useDash();
  const id = safeId(useId());
  const r = 64;
  const c = 2 * Math.PI * r;
  const pct = rate ?? 0;
  return (
    <div className="dx-ring">
      <svg viewBox="0 0 150 150" role="img" aria-label={`${d('rate.title')}: ${rate ?? '-'}%`}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#14a06c" />
            <stop offset="1" stopColor="#0c7f56" />
          </linearGradient>
        </defs>
        <circle cx="75" cy="75" r={r} className="dx-ring__bg" />
        {rate !== null && pct > 0 && (
          <circle cx="75" cy="75" r={r} fill="none" stroke={`url(#${id})`} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 75 75)" />
        )}
      </svg>
      <div className="dx-ring__value">
        <b>{rate === null ? '-' : `${rate}%`}</b>
        {children}
      </div>
    </div>
  );
}

export function Bars({ values }) {
  const max = Math.max(1, ...values);
  return (
    <div className="dx-bars" aria-hidden="true">
      {values.map((v, i) => (
        <i key={i} style={{ height: `${Math.max(6, (v / max) * 82)}px` }} />
      ))}
    </div>
  );
}

export function AreaLine({ values }) {
  const id = safeId(useId());
  const W = 260;
  const H = 110;
  const nums = values.length > 1 ? values.map((v) => v ?? 0) : [0, 0];
  const max = Math.max(1, ...nums);
  const pts = nums.map((v, i) => [(i * W) / Math.max(nums.length - 1, 1), H - 18 - (v / max) * (H - 50)]);
  const line = curve(pts);
  return (
    <svg className="dx-arealine" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#6b5cf0" stopOpacity=".28" />
          <stop offset="1" stopColor="#6b5cf0" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${W},${H} L0,${H}Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="#6b5cf0" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
