import { useState } from 'react';
import { api } from '../api.js';
import { useFetch } from '../hooks.js';
import { fmtMs, nf, pretty, timeAgo } from '../format.js';
import { useLang } from '../i18n.jsx';
import { Reveal, StatusPill } from './ui.jsx';
import AgentRun, { AgentBadge } from './dashboard/AgentRun.jsx';

function RunList({ runs, activeId, onSelect }) {
  const { t, lang } = useLang();
  if (runs.length === 0) return <p className="muted">{t('runs.empty')}</p>;
  return (
    <ul className="run-list">
      {runs.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            className={`run-item ${r.id === activeId ? 'is-active' : ''}`}
            aria-current={r.id === activeId ? 'true' : undefined}
            onClick={() => onSelect(r.id)}
          >
            <span className="run-item__top">
              <StatusPill status={r.status} />
              <span className="muted small">{timeAgo(r.createdAt, lang)}</span>
            </span>
            <span className="run-item__prompt" dir="auto">{r.prompt}</span>
            <span className="muted small">{t('runs.steps', { n: r.stepCount })}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function TracePanel({ runId }) {
  const { t } = useLang();
  const [open, setOpen] = useState(null);
  const { data, error } = useFetch(() => (runId ? api.trace(runId) : Promise.resolve(null)), [runId], 2500);
  const trace = data?.data;

  if (!runId) {
    return (
      <div className="panel">
        <p className="muted">{t('trace.select')}</p>
      </div>
    );
  }
  if (!trace || trace.run.id !== runId) {
    return (
      <div className="panel">
        <p className="muted">{error ? t('common.errorApi') : t('common.loading')}</p>
      </div>
    );
  }

  const { run, totals, steps, events = [] } = trace;
  const maxMs = Math.max(1, ...steps.map((s) => s.durationMs ?? 0));

  return (
    <div className="panel">
      <div className="panel__head">
        <h3>{t('trace.title')}</h3>
        <span className="row">
          {run.status === 'running' && (
            <span className="live">
              <span className="dot dot--accent is-live" aria-hidden="true" />
              {t('trace.live')}
            </span>
          )}
          <StatusPill status={run.status} />
        </span>
      </div>

      <p className="trace__prompt" dir="auto">{run.prompt}</p>

      <dl className="totals">
        <div><dt>{t('trace.steps')}</dt><dd>{nf.format(totals.steps)}</dd></div>
        <div><dt>{t('trace.toolTime')}</dt><dd>{fmtMs(totals.toolTimeMs, t)}</dd></div>
        <div><dt>{t('trace.humanWait')}</dt><dd>{fmtMs(totals.humanWaitMs, t)}</dd></div>
        <div><dt>{t('trace.wall')}</dt><dd>{fmtMs(totals.wallClockMs, t)}</dd></div>
      </dl>

      {run.summary && (
        <div className="summary">
          <div className="muted small">{t('trace.summary')}</div>
          <p dir="auto">{run.summary}</p>
        </div>
      )}

      <AgentRun run={run} events={events} />

      {steps.length === 0 ? (
        <p className="muted">{t('trace.noSteps')}</p>
      ) : (
        <ol className="steps">
          {steps.map((s, i) => {
            const width = Math.max(3, Math.round(((s.durationMs ?? 0) / maxMs) * 100));
            return (
              <li className="step" key={s.id}>
                <button
                  type="button"
                  className="step__row"
                  aria-expanded={open === s.id}
                  onClick={() => setOpen(open === s.id ? null : s.id)}
                >
                  <span className="step__idx">{s.stepIndex}</span>
                  <span className="step__tool">{s.toolName} <AgentBadge agent={s.agent} /></span>
                  <StatusPill status={s.status} />
                  <span className="step__ms">{fmtMs(s.durationMs, t)}</span>
                  <span className="step__bar">
                    <span className={`bar bar--${s.status}`} style={{ width: `${width}%`, animationDelay: `${i * 45}ms` }} />
                  </span>
                </button>

                {open === s.id && (
                  <div className="step__detail">
                    {s.decidedBy && <p className="muted small" dir="auto">{t('trace.decidedBy', { name: s.decidedBy })}</p>}
                    <div className="muted small">{t('trace.input')}</div>
                    <pre dir="ltr">{pretty(s.input)}</pre>
                    {s.output != null && (
                      <>
                        <div className="muted small">{t('trace.output')}</div>
                        <pre dir="ltr">{pretty(s.output)}</pre>
                      </>
                    )}
                    {s.error && (
                      <>
                        <div className="muted small">{t('trace.error')}</div>
                        <pre dir="ltr">{s.error}</pre>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export default function Runs({ runs, activeId, onSelect }) {
  const { t } = useLang();
  return (
    <section className="container section" id="runs">
      <Reveal className="section__head">
        <h2>{t('runs.title')}</h2>
        <p className="muted">{t('runs.subtitle')}</p>
      </Reveal>
      <Reveal className="runs-grid" delay={80}>
        <div className="runs-grid__list">
          <RunList runs={runs} activeId={activeId} onSelect={onSelect} />
        </div>
        <div className="runs-grid__trace">
          <TracePanel key={activeId ?? 'none'} runId={activeId} />
        </div>
      </Reveal>
    </section>
  );
}
