import { api } from '../api.js';
import { useFetch } from '../hooks.js';
import { useLang } from '../i18n.jsx';
import { analyticsStrings } from '../analyticsStrings.js';
import './analytics.css';

function useAnalyticsText() {
  const { lang } = useLang();
  const s = (key, vars) => {
    const raw = analyticsStrings[lang]?.[key] ?? analyticsStrings.en[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? vars[k] : ''));
  };
  return { s, lang };
}

const nf = (lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en');

// 45 -> "45 s", 190 -> "3 min", 7300 -> "2 h"
function duration(seconds, lang) {
  if (seconds === null || seconds === undefined) return null;
  const f = nf(lang);
  const unit = lang === 'ar' ? { s: 'ث', m: 'د', h: 'س' } : { s: 's', m: 'min', h: 'h' };
  if (seconds < 60) return `${f.format(seconds)} ${unit.s}`;
  if (seconds < 3600) return `${f.format(Math.round(seconds / 60))} ${unit.m}`;
  return `${f.format(Math.round((seconds / 3600) * 10) / 10)} ${unit.h}`;
}

function Tile({ label, value, hint }) {
  return (
    <div className="an-tile">
      <span className="an-tile__label">{label}</span>
      <strong className="an-tile__value">{value}</strong>
      {hint && <span className="an-tile__hint">{hint}</span>}
    </div>
  );
}

export default function Analytics() {
  const { s, lang } = useAnalyticsText();
  const f = nf(lang);
  const { data } = useFetch(() => api.analytics(), [], 10000);
  const d = data?.data;
  if (!d) return null;

  const decided = d.approvals.approved + d.approvals.rejected;
  const hasData = decided > 0 || d.tools.length > 0;
  const maxP95 = Math.max(1, ...d.tools.map((t) => t.p95Ms ?? 0));
  const maxSent = Math.max(1, ...d.emailsPerDay.map((e) => e.sent));
  const totalSent = d.emailsPerDay.reduce((sum, e) => sum + e.sent, 0);
  const rate = d.approvals.approvalRate;

  return (
    <section className="an container" id="insights" aria-labelledby="an-title">
      <div className="an-head">
        <h2 id="an-title">{s('an.title')}</h2>
        <p>{s('an.sub')}</p>
      </div>

      {!hasData ? (
        <p className="an-empty">{s('an.empty')}</p>
      ) : (
        <>
          <div className="an-tiles">
            <Tile
              label={s('an.approvalRate')}
              value={rate === null ? s('an.none') : `${f.format(Math.round(rate * 100))}%`}
              hint={s('an.approvalRateHint', { approved: f.format(d.approvals.approved), rejected: f.format(d.approvals.rejected) })}
            />
            <Tile
              label={s('an.avgDecision')}
              value={duration(d.approvals.avgDecisionSeconds, lang) ?? s('an.none')}
              hint={
                d.approvals.medianDecisionSeconds !== null
                  ? s('an.medianHint', { value: duration(d.approvals.medianDecisionSeconds, lang) })
                  : null
              }
            />
            <Tile
              label={s('an.runs')}
              value={f.format(d.runs.completed)}
              hint={s('an.runsHint', { failed: f.format(d.runs.failed), waiting: f.format(d.runs.waiting) })}
            />
            <Tile label={s('an.security')} value={f.format(d.security.injections)} hint={s('an.securityHint')} />
          </div>

          <div className="an-grid">
            <div className="an-card">
              <h3>{s('an.toolsTitle')}</h3>
              <table className="an-table">
                <thead>
                  <tr>
                    <th>{s('an.tool')}</th>
                    <th>{s('an.calls')}</th>
                    <th>{s('an.avg')}</th>
                    <th>{s('an.p95')}</th>
                    <th>{s('an.errors')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.tools.map((t) => (
                    <tr key={t.tool}>
                      <td dir="ltr" className="an-mono">
                        {t.tool}
                        <span className="an-bar" aria-hidden="true">
                          <span style={{ inlineSize: `${Math.max(3, ((t.p95Ms ?? 0) / maxP95) * 100)}%` }} />
                        </span>
                      </td>
                      <td>{f.format(t.calls)}</td>
                      <td dir="ltr">{f.format(t.avgMs)} ms</td>
                      <td dir="ltr">{f.format(t.p95Ms)} ms</td>
                      <td className={t.errors ? 'an-bad' : ''}>{f.format(t.errors)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="an-card">
              <h3>{s('an.emailsTitle')}</h3>
              <p className="an-sub">{s('an.emailsTotal', { n: f.format(totalSent), days: f.format(d.days) })}</p>
              <ul className="an-days" aria-label={s('an.emailsTitle')}>
                {d.emailsPerDay.map((e) => (
                  <li key={e.day} title={`${e.day}: ${e.sent}`}>
                    <span className="an-days__n">{f.format(e.sent)}</span>
                    <span className="an-days__bar" style={{ blockSize: `${Math.max(4, (e.sent / maxSent) * 100)}%` }} />
                    <span className="an-days__d" dir="ltr">
                      {e.day.slice(8)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
