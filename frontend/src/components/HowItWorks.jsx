import { useDemoText } from '../demoText.js';
import './demo.css';

const ICONS = {
  ask: <path d="M4 5h16v10H9l-5 4V5z" />,
  work: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
    </>
  ),
  decide: (
    <>
      <path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3z" />
      <path d="M8.5 12.2l2.4 2.4 4.6-4.8" />
    </>
  ),
  record: (
    <>
      <path d="M6 3h9l3 3v15H6V3z" />
      <path d="M9 11h6M9 15h6" />
    </>
  ),
};

function Icon({ name }) {
  return (
    <svg className="hw-icon" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

const STEPS = [
  ['1', 'ask'],
  ['2', 'work'],
  ['3', 'decide'],
  ['4', 'record'],
];

export default function HowItWorks() {
  const d = useDemoText();
  return (
    <section className="hw container" id="how" aria-labelledby="hw-title">
      <div className="hw-head">
        <h2 id="hw-title">{d('how.title')}</h2>
        <p>{d('how.sub')}</p>
      </div>

      <ol className="hw-steps">
        {STEPS.map(([n, icon]) => (
          <li key={n} className="hw-step">
            <span className="hw-step__n">{n}</span>
            <Icon name={icon} />
            <strong>{d(`how.${n}.t`)}</strong>
            <span>{d(`how.${n}.d`)}</span>
          </li>
        ))}
      </ol>

      <div className="hw-control">
        <h3>{d('ctl.title')}</h3>
        <ul>
          {['1', '2', '3'].map((n) => (
            <li key={n}>
              <strong>{d(`ctl.${n}.t`)}</strong>
              <span>{d(`ctl.${n}.d`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
