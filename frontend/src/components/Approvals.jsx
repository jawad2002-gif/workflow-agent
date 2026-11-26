import { useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useApprovalText, timeAgo, timeUntil } from '../approvalText.js';
import { CustomerLink } from './CustomerCard.jsx';
import './approvals.css';

// Turns an approval (with the preview the API attaches) into what the card shows.
function describe(a) {
  const p = a.preview;
  if (p?.kind === 'email') return { kind: p.emailKind, customerId: p.customerId, name: p.toName, email: p.to, vip: p.tier === 'vip' };
  if (p?.kind === 'discount') return { kind: 'discount', customerId: p.customerId, name: p.customerName, email: p.email, vip: p.tier === 'vip' };
  return { kind: 'other', name: a.payload?.description ?? a.actionType, email: '', vip: false };
}

function Item({ approval, canDecide, disabled, onDecide, defaultOpen }) {
  const { s, lang } = useApprovalText();
  const [open, setOpen] = useState(defaultOpen);
  const d = describe(approval);
  const p = approval.preview;
  const hasBody = p?.kind === 'email' || p?.kind === 'discount';

  return (
    <li className="ap-item">
      <div className="ap-item__head">
        <div className="ap-item__who">
          <span className={`ap-kind ap-kind--${d.kind}`}>{s(`ap.kind.${d.kind}`)}</span>
          <CustomerLink id={d.customerId}>{d.name}</CustomerLink>
          {d.vip && <span className="ap-vip">{s('ap.vip')}</span>}
          {d.email && (
            <span className="ap-email" dir="ltr">
              {d.email}
            </span>
          )}
        </div>

        <div className="ap-item__side">
          <span className="ap-age">{timeAgo(approval.createdAt, lang)}</span>
          {approval.expired ? (
            <span className="ap-expiry ap-expiry--over" title={s('ap.expiredHint')}>
              {s('ap.expired')}
            </span>
          ) : (
            approval.expiresAt &&
            new Date(approval.expiresAt).getTime() - Date.now() < 3 * 3600 * 1000 && (
              <span className="ap-expiry">{s('ap.expiresIn', { when: timeUntil(approval.expiresAt, lang) })}</span>
            )
          )}
          {hasBody && (
            <button type="button" className="ap-link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? s('ap.hideMessage') : s('ap.showMessage')}
            </button>
          )}
          {canDecide && (
            <>
              <button type="button" className="ap-btn" disabled={disabled} onClick={() => onDecide(approval, 'reject')}>
                {s('ap.reject')}
              </button>
              <button
                type="button"
                className="ap-btn ap-btn--primary"
                disabled={disabled || approval.expired}
                onClick={() => onDecide(approval, 'approve')}
              >
                {s('ap.approve')}
              </button>
            </>
          )}
        </div>
      </div>

      {open && p?.kind === 'email' && (
        <div className="ap-body">
          <dl>
            <dt>{s('ap.to')}</dt>
            <dd dir="ltr">
              {p.toName} &lt;{p.to}&gt;
            </dd>
            <dt>{s('ap.subject')}</dt>
            <dd dir="ltr">{p.subject}</dd>
            {p.orderRef && (
              <>
                <dt>{s('ap.order')}</dt>
                <dd dir="ltr">#{p.orderRef}</dd>
              </>
            )}
          </dl>
          <pre className="ap-message" dir="ltr">
            {p.body}
          </pre>
        </div>
      )}

      {open && p?.kind === 'discount' && (
        <div className="ap-body">
          <dl>
            <dt>{s('ap.kind.discount')}</dt>
            <dd>
              {s('ap.discountFor', { percent: p.percent })} {p.customerName}
            </dd>
            <dt>{s('ap.to')}</dt>
            <dd dir="ltr">{p.email}</dd>
            <dt>{s('ap.reason')}</dt>
            <dd dir="ltr">{p.reason}</dd>
          </dl>
        </div>
      )}
    </li>
  );
}

export default function Approvals({ approvals, onDecided, notify }) {
  const { s } = useApprovalText();
  const { canDecide } = useAuth();
  const [hidden, setHidden] = useState(() => new Set());
  const [busy, setBusy] = useState(null); // { runId, done, n }

  // One card per agent run, so a reviewer can decide a whole batch at once.
  const groups = useMemo(() => {
    const byRun = new Map();
    for (const a of approvals) {
      if (hidden.has(a.id)) continue;
      if (!byRun.has(a.runId)) byRun.set(a.runId, { runId: a.runId, prompt: a.runPrompt, items: [] });
      byRun.get(a.runId).items.push(a);
    }
    return [...byRun.values()];
  }, [approvals, hidden]);

  // Decisions run one after another: the run resumes only when its last approval is decided.
  async function decideMany(runId, items, decision) {
    setBusy({ runId, done: 0, n: items.length });
    try {
      for (let i = 0; i < items.length; i += 1) {
        await api.decide(items[i].id, decision);
        setHidden((prev) => new Set(prev).add(items[i].id));
        setBusy({ runId, done: i + 1, n: items.length });
      }
    } catch (err) {
      const key = `ap.err.${err.code}`;
      const localized = s(key);
      notify(localized === key ? err.message : localized);
    } finally {
      setBusy(null);
      await onDecided();
    }
  }

  function approveAll(group) {
    const approvable = group.items.filter((a) => !a.expired);
    if (approvable.length === 0) return;
    if (approvable.length > 1 && !window.confirm(s('ap.confirmAll', { n: approvable.length }))) return;
    decideMany(group.runId, approvable, 'approve');
  }

  return (
    <section id="approvals" className="ap">
      <div className="container">
        <div className="section__head">
          <h2>{s('ap.title')}</h2>
          <p>{s('ap.subtitle')}</p>
        </div>

        {!canDecide && <p className="ap-note">{s('ap.readonlyHint')}</p>}

        {groups.length === 0 ? (
          <div className="empty">{s('ap.empty')}</div>
        ) : (
          groups.map((group) => {
            const working = busy?.runId === group.runId;
            return (
              <article className="ap-group" key={group.runId}>
                <div className="ap-group__head">
                  <div className="ap-group__cmd">
                    <span className="ap-group__label">{s('ap.command')}</span>
                    <span className="ap-group__prompt" dir="auto">
                      {group.prompt}
                    </span>
                  </div>
                  {canDecide && group.items.length > 1 && (
                    <div className="ap-group__actions">
                      <button
                        type="button"
                        className="ap-btn"
                        disabled={Boolean(busy)}
                        onClick={() => decideMany(group.runId, group.items, 'reject')}
                      >
                        {s('ap.rejectAll')}
                      </button>
                      <button
                        type="button"
                        className="ap-btn ap-btn--primary"
                        disabled={Boolean(busy) || group.items.every((a) => a.expired)}
                        onClick={() => approveAll(group)}
                      >
                        {working ? s('ap.working', { done: busy.done, n: busy.n }) : s('ap.approveAll', { n: group.items.filter((a) => !a.expired).length })}
                      </button>
                    </div>
                  )}
                </div>

                <ul className="ap-list">
                  {group.items.map((a) => (
                    <Item
                      key={a.id}
                      approval={a}
                      canDecide={canDecide}
                      disabled={Boolean(busy)}
                      defaultOpen={group.items.length <= 2}
                      onDecide={(item, decision) => decideMany(group.runId, [item], decision)}
                    />
                  ))}
                </ul>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
