import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLang } from '../i18n.jsx';
import { customerStrings } from '../customerStrings.js';
import './customer.css';

const EVENT = 'wa:open-customer';

/** Call from anywhere: opens the customer card for this customer id. */
export function openCustomer(id) {
  if (id) window.dispatchEvent(new CustomEvent(EVENT, { detail: { id } }));
}

/** A customer name that opens the card when clicked. */
export function CustomerLink({ id, children }) {
  const { lang } = useLang();
  if (!id) return <strong>{children}</strong>;
  return (
    <button type="button" className="cc-link" onClick={() => openCustomer(id)}
      title={customerStrings[lang]['cc.view']}>
      {children}
    </button>
  );
}

function useText() {
  const { lang } = useLang();
  const s = (key, vars) => {
    const raw = customerStrings[lang]?.[key] ?? customerStrings.en[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? vars[k] : ''));
  };
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : 'en';
  const date = (iso) =>
    iso ? new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)) : '';
  const money = (n) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(n ?? 0);
  const label = (prefix, value) => {
    const key = `${prefix}.${value}`;
    return customerStrings[lang]?.[key] ?? customerStrings.en[key] ?? value;
  };
  return { s, date, money, label };
}

function Section({ title, empty, children }) {
  return (
    <section className="cc-section">
      <h3>{title}</h3>
      {empty ? <p className="cc-empty">{empty}</p> : <ul>{children}</ul>}
    </section>
  );
}

export default function CustomerCard() {
  const { s, date, money, label } = useText();
  const [id, setId] = useState(null);
  const [state, setState] = useState({ loading: false, error: false, data: null });
  const closeRef = useRef(null);

  useEffect(() => {
    const onOpen = (e) => setId(e.detail.id);
    window.addEventListener(EVENT, onOpen);
    return () => window.removeEventListener(EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    setState({ loading: true, error: false, data: null });
    api
      .customer(id)
      .then((r) => alive && setState({ loading: false, error: false, data: r.data }))
      .catch(() => alive && setState({ loading: false, error: true, data: null }));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    if (!id) return undefined;
    closeRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && setId(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id]);

  if (!id) return null;
  const d = state.data;

  return (
    <div className="cc-backdrop" onClick={() => setId(null)}>
      <aside className="cc-panel" role="dialog" aria-modal="true" aria-label={d?.customer.name ?? s('cc.loading')}
        onClick={(e) => e.stopPropagation()}>
        <button ref={closeRef} type="button" className="cc-close" onClick={() => setId(null)} aria-label={s('cc.close')}>
          ×
        </button>

        {state.loading && <p className="cc-empty">{s('cc.loading')}</p>}
        {state.error && <p className="cc-empty">{s('cc.error')}</p>}

        {d && (
          <>
            <header className="cc-head">
              <div className="cc-name">
                <h2>{d.customer.name}</h2>
                <span className={`cc-tier cc-tier--${d.customer.tier}`}>
                  {d.customer.tier === 'vip' ? s('cc.vip') : s('cc.standard')}
                </span>
              </div>
              <span className="cc-email" dir="ltr">{d.customer.email}</span>
              <span className="cc-since">{s('cc.since', { date: date(d.customer.createdAt) })}</span>
            </header>

            <div className="cc-stats">
              <div><strong>{d.summary.orders}</strong><span>{s('cc.orders')}</span></div>
              <div className={d.summary.unpaid ? 'is-bad' : ''}><strong>{d.summary.unpaid}</strong><span>{s('cc.unpaid')}</span></div>
              <div className={d.summary.unpaidAmount ? 'is-bad' : ''}><strong>{money(d.summary.unpaidAmount)}</strong><span>{s('cc.unpaidAmount')}</span></div>
              <div><strong>{d.summary.delayed}</strong><span>{s('cc.delayed')}</span></div>
            </div>

            <Section title={s('cc.ordersTitle')} empty={d.orders.length === 0 ? s('cc.none') : null}>
              {d.orders.map((o) => (
                <li key={o.orderId} className="cc-row">
                  <div>
                    <strong dir="ltr">{s('cc.order', { id: o.orderId.slice(0, 8) })}</strong>
                    <span className="cc-muted">{money(o.totalAmount)} · {s('cc.hours', { n: o.hoursOld })}</span>
                  </div>
                  <div className="cc-pills">
                    <span className="cc-pill">{label('cc.st', o.status)}</span>
                    <span className={`cc-pill cc-pill--${o.paymentStatus}`}>{label('cc.pay', o.paymentStatus)}</span>
                    {o.delayed && <span className="cc-pill cc-pill--bad">{s('cc.flag.delayed')}</span>}
                  </div>
                </li>
              ))}
            </Section>

            <Section title={s('cc.emailsTitle')} empty={d.emails.length === 0 ? s('cc.none') : null}>
              {d.emails.map((e) => (
                <li key={e.id} className="cc-row">
                  <div>
                    <strong dir="ltr">{e.subject}</strong>
                    <span className="cc-muted">{date(e.sentAt ?? e.createdAt)}</span>
                  </div>
                  <span className={`cc-pill ${e.status === 'sent' ? 'cc-pill--paid' : ''}`}>{s(`cc.${e.status}`)}</span>
                </li>
              ))}
            </Section>

            <Section title={s('cc.ticketsTitle')} empty={d.tickets.length === 0 ? s('cc.none') : null}>
              {d.tickets.map((t) => (
                <li key={t.id} className="cc-row">
                  <div>
                    <strong dir="ltr">{t.subject}</strong>
                    <span className="cc-muted">{date(t.createdAt)}</span>
                  </div>
                  <span className="cc-pill">{label('cc.ticket', t.status)}</span>
                </li>
              ))}
            </Section>

            {d.discounts.length > 0 && (
              <Section title={s('cc.discountsTitle')}>
                {d.discounts.map((x) => (
                  <li key={x.code} className="cc-row">
                    <div>
                      <strong dir="ltr">{x.code} · {x.percent}%</strong>
                      <span className="cc-muted">{s('cc.expires', { date: date(x.expiresAt) })}</span>
                    </div>
                  </li>
                ))}
              </Section>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
