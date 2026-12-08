import { useAgentText, AGENT_ORDER, AGENT_COLORS } from './agentText.js';
import { useDash } from './dashText.js';
import './agents.css';

// Works out what each agent is doing in this run, from the run's phase and its timeline.
function agentStatuses(run, events) {
  const has = (event) => events.some((e) => e.event === event);
  const failedAgent = events.find((e) => e.event === 'agent.failed')?.agent;
  const running = run.status === 'running';
  const skippedExec = has('execution.skipped');
  const st = {};

  st.planner = run.plan ? 'done' : running && run.phase === 'planning' ? 'active' : 'pending';
  st.research = has('research.done') ? 'done' : running && run.phase === 'research' ? 'active' : 'pending';
  st.analysis = run.analysis ? 'done' : skippedExec ? 'skipped' : running && run.phase === 'analysis' ? 'active' : 'pending';
  if (skippedExec) st.execution = 'skipped';
  else if (has('execution.done')) st.execution = 'done';
  else if (run.status === 'awaiting_approval') st.execution = 'waiting';
  else st.execution = running && run.phase === 'execution' ? 'active' : 'pending';
  if (has('risk.assessed')) st.risk = 'done';
  else st.risk = skippedExec || has('execution.done') ? 'skipped' : 'pending';
  st.reviewer = run.review ? 'done' : running && run.phase === 'review' ? 'active' : 'pending';
  if (failedAgent && st[failedAgent]) st[failedAgent] = 'failed';
  return st;
}

export function AgentBadge({ agent }) {
  const { a } = useAgentText();
  if (!agent) return null;
  return (
    <span className="ag-badge" style={{ '--ag': AGENT_COLORS[agent] ?? '#888' }}>
      {a(`short.${agent}`)}
    </span>
  );
}

export function RiskAssessment({ risk }) {
  const { a } = useAgentText();
  const { d } = useDash();
  if (!risk) return null;
  const label = risk.level === 'critical' ? a('risk.critical') : d(`risk.${risk.level}`);
  return (
    <div className={`ag-risk ag-risk--${risk.level}`}>
      <div className="ag-risk__head">
        <strong>{a('risk.title')}</strong>
        <span className="ag-risk__level">{label}</span>
        <span className="ag-risk__score" dir="ltr">{a('risk.score')}: {risk.score}/100</span>
      </div>
      <div className="ag-meter" aria-hidden="true"><i style={{ width: `${risk.score}%` }} /></div>
      <ul>
        {(risk.reasons ?? []).map((r) => (
          <li key={r.key}>{a(`risk.r.${r.key}`, r.params)}</li>
        ))}
      </ul>
    </div>
  );
}

export default function AgentRun({ run, events }) {
  const { a, lang } = useAgentText();
  const { d } = useDash();

  if (!run.phase) {
    return <p className="ag-note">{a('run.legacy')}</p>;
  }

  const status = agentStatuses(run, events);
  const eventText = (e) => {
    const p = { ...e.details };
    if (p.tool) p.tool = a(`tool.${p.tool}`);
    if (p.level) p.level = p.level === 'critical' ? a('risk.critical') : d(`risk.${p.level}`);
    if (p.verdict) p.verdict = a(`verdict.${p.verdict}`);
    return a(`ev.${e.event}`, p);
  };
  const time = (iso) =>
    new Date(iso).toLocaleTimeString(lang === 'ar' ? 'ar-u-nu-latn' : 'en', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const review = run.review;

  return (
    <div className="ag-run">
      <h4 className="ag-h">{a('run.pipeline')}</h4>
      <ol className="ag-pipe">
        {AGENT_ORDER.map((agent) => (
          <li key={agent} className={`ag-pipe__item is-${status[agent]}`} style={{ '--ag': AGENT_COLORS[agent] }}>
            <span className="ag-pipe__name">{a(`short.${agent}`)}</span>
            <span className="ag-pipe__st">{a(`st.${status[agent]}`)}</span>
          </li>
        ))}
      </ol>

      {run.plan && (
        <>
          <h4 className="ag-h">{a('run.plan')}</h4>
          <ol className="ag-plan">
            {run.plan.steps.map((s, i) => (
              <li key={i}>
                <AgentBadge agent={s.agent} />
                <span dir="auto">{s.task}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {run.analysis && (
        <>
          <h4 className="ag-h">{a('run.findings')}</h4>
          <div className="ag-findings" dir="auto">{run.analysis}</div>
        </>
      )}

      {review && (
        <>
          <h4 className="ag-h">
            {a('run.review')} <span className={`ag-verdict ag-verdict--${review.verdict}`}>{a(`verdict.${review.verdict}`)}</span>
          </h4>
          <ul className="ag-checks">
            {review.checks.map((c) => (
              <li key={c.key} className={c.ok ? 'is-ok' : 'is-bad'}>
                <span aria-hidden="true">{c.ok ? '✓' : '!'}</span> {a(`check.${c.key}`, c.params)}
              </li>
            ))}
          </ul>
          <dl className="ag-facts">
            {['emailsSent', 'discountsIssued', 'actionsRejected', 'failedSteps'].map((k) => (
              <div key={k}>
                <dt>{a(`fact.${k}`)}</dt>
                <dd>{review.facts?.[k] ?? 0}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {events.length > 0 && (
        <details className="ag-timeline">
          <summary>{a('run.timeline')} ({events.length})</summary>
          <ol>
            {events.map((e) => (
              <li key={e.id}>
                <span className="ag-time" dir="ltr">{time(e.createdAt)}</span>
                <AgentBadge agent={e.agent} />
                <span dir="auto">{eventText(e)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
