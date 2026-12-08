import { useAgentText, AGENT_ORDER, AGENT_TOOLS, AGENT_COLORS } from './agentText.js';
import { useDash } from './dashText.js';
import { AgentBadge } from './AgentRun.jsx';
import './agents.css';

const RULE_BASED = new Set(['risk', 'reviewer']);
const RISK_LEVELS = ['low', 'medium', 'high', 'critical'];
const RISK_COLORS = { low: '#14a06c', medium: '#f08a1c', high: '#e5333f', critical: '#b0102a' };

export default function AgentsView({ analytics }) {
  const { a } = useAgentText();
  const { d } = useDash();
  const ag = analytics?.agents ?? { steps: [], events: [], risk: [] };

  const step = (agent) => ag.steps.find((s) => s.agent === agent);
  const ev = (event) => ag.events.find((e) => e.event === event);
  const n = (event) => ev(event)?.n ?? 0;
  const riskTotal = ag.risk.reduce((s, r) => s + r.n, 0);

  const statsFor = (agent) => {
    switch (agent) {
      case 'planner':
        return [['stat.plans', n('plan.created')]];
      case 'analysis':
        return [['stat.analyses', n('analysis.done')]];
      case 'risk':
        return [['stat.assessed', riskTotal]];
      case 'reviewer':
        return [['stat.reviews', n('review.done')], ['stat.passed', ev('review.done')?.passed ?? 0]];
      case 'execution':
        return [
          ['stat.calls', step('execution')?.calls ?? 0],
          ['stat.errors', step('execution')?.errors ?? 0],
          ['stat.paused', n('execution.paused')],
        ];
      default: {
        const s = step(agent);
        return [
          ['stat.calls', s?.calls ?? 0],
          ['stat.errors', s?.errors ?? 0],
          ['stat.avg', s?.avgMs != null ? `${s.avgMs} ms` : '—'],
        ];
      }
    }
  };

  return (
    <div className="ag-page">
      <div className="ag-page__head">
        <h1>{a('page.title')}</h1>
        <p className="dx-sub">{a('page.sub')}</p>
      </div>

      <section className="dx-card ag-flow">
        <h2>{a('page.flow')}</h2>
        <ol>
          {AGENT_ORDER.map((agent) => (
            <li key={agent}><AgentBadge agent={agent} /></li>
          ))}
          <li><span className="ag-badge" style={{ '--ag': '#5a4be3' }}>{a('agent.human')}</span></li>
        </ol>
      </section>

      <section className="ag-grid">
        {AGENT_ORDER.map((agent, i) => (
          <article key={agent} className="dx-card ag-card" style={{ '--ag': AGENT_COLORS[agent] }}>
            <div className="ag-card__top">
              <span className="ag-card__num">{i + 1}</span>
              <span className="ag-card__name">{a(`agent.${agent}`)}</span>
              <span className="ag-how">{a(RULE_BASED.has(agent) ? 'how.rules' : 'how.ai')}</span>
            </div>
            <p>{a(`role.${agent}`)}</p>
            <div className="ag-tools" dir="ltr">
              {AGENT_TOOLS[agent] ? AGENT_TOOLS[agent].map((t) => <code key={t}>{t}</code>) : <span className="dx-sub">{a('noTools')}</span>}
            </div>
            <dl className="ag-stats">
              {statsFor(agent).map(([k, v]) => (
                <div key={k}><dt>{a(k)}</dt><dd>{v}</dd></div>
              ))}
            </dl>
          </article>
        ))}
      </section>

      <section className="dx-card ag-riskcard">
        <h2>{a('page.riskTitle')}</h2>
        {riskTotal === 0 ? (
          <p className="dx-sub">{a('page.noRisk')}</p>
        ) : (
          <div className="ag-riskbars">
            {RISK_LEVELS.map((level) => {
              const r = ag.risk.find((x) => x.level === level);
              const count = r?.n ?? 0;
              return (
                <div key={level} className="ag-riskbar">
                  <span>{level === 'critical' ? a('risk.critical') : d(`risk.${level}`)}</span>
                  <div><i style={{ width: `${(count / riskTotal) * 100}%`, background: RISK_COLORS[level] }} /></div>
                  <span className="dx-sub" dir="ltr">{count}{r ? ` · ${r.avgScore}` : ''}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
