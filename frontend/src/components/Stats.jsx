import { useCountUp } from '../hooks.js';
import { nf } from '../format.js';
import { useLang } from '../i18n.jsx';
import { Reveal } from './ui.jsx';

function StatCard({ label, value, alert, delay }) {
  const isNumber = typeof value === 'number';
  const shown = useCountUp(isNumber ? value : 0);
  return (
    <Reveal className={`stat ${alert ? 'stat--alert' : ''}`} delay={delay}>
      <div className="stat__label">
        {alert && <span className="dot dot--amber is-live" aria-hidden="true" />}
        {label}
      </div>
      <div className="stat__value">{isNumber ? nf.format(shown) : '-'}</div>
    </Reveal>
  );
}

export default function Stats({ overview }) {
  const { t } = useLang();
  const o = overview ?? {};
  return (
    <section className="container section" id="overview">
      <div className="stats">
        <StatCard label={t('stats.delayed')} value={o.delayedOrders} delay={0} />
        <StatCard label={t('stats.runs')} value={o.totalRuns} delay={70} />
        <StatCard label={t('stats.steps')} value={o.totalSteps} delay={140} />
        <StatCard label={t('stats.pending')} value={o.pendingApprovals} alert={o.pendingApprovals > 0} delay={210} />
        <StatCard label={t('stats.emails')} value={o.emailsSent} delay={280} />
      </div>
    </section>
  );
}
