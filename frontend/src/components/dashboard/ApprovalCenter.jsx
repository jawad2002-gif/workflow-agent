import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useApprovalText, timeAgo } from '../../approvalText.js';
import { useDash } from './dashText.js';
import { Icon } from './Icon.jsx';
import Modal from './Modal.jsx';

// Risk comes from a simple rule per action type (not from the model's opinion).
export function riskOf(a) {
  if (a.actionType === 'issue_discount') {
    const pct = Number(a.preview?.percent ?? a.payload?.input?.percent ?? 0);
    return pct > 10 ? 'high' : 'medium';
  }
  if (a.actionType === 'send_email') return 'low';
  return 'medium';
}

function describeApproval(a, d) {
  const p = a.preview;
  if (a.actionType === 'send_email') {
    return { title: d(p?.emailKind === 'reminder' ? 'act.reminder' : 'act.apology'), who: p?.toName ?? '', email: p?.to ?? '' };
  }
  if (a.actionType === 'issue_discount') {
    return { title: d('act.discount', { n: p?.percent ?? a.payload?.input?.percent ?? '?' }), who: p?.customerName ?? '', email: p?.email ?? '' };
  }
  return { title: d('act.other'), who: a.payload?.description ?? a.actionType, email: '' };
}

function Preview({ approval }) {
  const { d } = useDash();
  const p = approval.preview;
  if (p?.kind === 'email') {
    return (
      <div className="dx-preview">
        <dl>
          <dt>{d('f.to')}</dt>
          <dd dir="ltr">{p.toName} &lt;{p.to}&gt;</dd>
          <dt>{d('f.subject')}</dt>
          <dd dir="ltr">{p.subject}</dd>
          {p.orderRef && (
            <>
              <dt>{d('f.order')}</dt>
              <dd dir="ltr">#{p.orderRef}</dd>
            </>
          )}
        </dl>
        <pre dir="ltr">{p.body}</pre>
      </div>
    );
  }
  if (p?.kind === 'discount') {
    return (
      <div className="dx-preview">
        <dl>
          <dt>{d('f.discount')}</dt>
          <dd>{d('act.discount', { n: p.percent })} - {p.customerName}</dd>
          <dt>{d('f.to')}</dt>
          <dd dir="ltr">{p.email}</dd>
          <dt>{d('f.reason')}</dt>
          <dd dir="ltr">{p.reason}</dd>
        </dl>
      </div>
    );
  }
  return <div className="dx-preview"><p>{approval.payload?.description ?? approval.actionType}</p></div>;
}

function Steps({ runId }) {
  const { d } = useDash();
  const [steps, setSteps] = useState(null);
  useEffect(() => {
    let alive = true;
    api
      .trace(runId)
      .then((r) => alive && setSteps(r?.data?.steps ?? r?.steps ?? []))
      .catch(() => alive && setSteps([]));
    return () => {
      alive = false;
    };
  }, [runId]);

  if (steps === null) return <p className="dx-sub">...</p>;
  if (steps.length === 0) return <p className="dx-sub">{d('det.noSteps')}</p>;
  return (
    <ol className="dx-steps">
      {steps.map((st, i) => (
        <li key={st.id ?? i}>
          <span>{st.toolName ?? st.tool ?? st.name ?? '-'}</span>
          <span className="dx-sub">{st.status}{st.durationMs != null ? ` · ${st.durationMs} ms` : ''}</span>
        </li>
      ))}
    </ol>
  );
}

export default function ApprovalCenter({ items, canDecide, onDecided, notify, limit, onViewAll }) {
  const { d, lang } = useDash();
  const { s } = useApprovalText();
  const [modal, setModal] = useState(null); // { type: 'approve' | 'reject' | 'details', approval }
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');

  const rows = limit ? items.slice(0, limit) : items;

  function open(type, approval) {
    setTyped('');
    setReason('');
    setModal({ type, approval });
  }
  const close = () => setModal(null);

  async function decide(approval, decision, why) {
    setBusy(true);
    try {
      await api.decide(approval.id, decision, why);
      setModal(null);
    } catch (err) {
      const key = `ap.err.${err.code}`;
      const localized = s(key);
      notify(localized === key ? err.message : localized);
    } finally {
      setBusy(false);
      await onDecided();
    }
  }

  const a = modal?.approval;
  const word = d('confirm.word');
  const high = a ? riskOf(a) === 'high' : false;
  const canApprove = !high || typed.trim().toLowerCase() === word.toLowerCase();

  return (
    <section className="dx-card dx-approvals" id="approvals">
      <header className="dx-card__head">
        <div className="dx-card__title">
          <span className="dx-shield"><Icon name="shield" /></span>
          <div>
            <h2>
              {d('a.title')} {items.length > 0 && <span className="dx-count">{items.length}</span>}
            </h2>
            <p>{d('a.sub')}</p>
          </div>
        </div>
        {onViewAll && (
          <button type="button" className="dx-link" onClick={onViewAll}>
            {d('a.viewAll')}
          </button>
        )}
      </header>

      {!canDecide && <p className="dx-note">{d('a.readonly')}</p>}

      {rows.length === 0 ? (
        <p className="dx-empty">{d('a.empty')}</p>
      ) : (
        <div className="dx-tablewrap">
          <table className="dx-table">
            <thead>
              <tr>
                <th>{d('a.num')}</th>
                <th>{d('a.action')}</th>
                <th>{d('a.target')}</th>
                <th>{d('a.risk')}</th>
                <th>{d('a.requested')}</th>
                <th>{d('a.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const info = describeApproval(row, d);
                const risk = riskOf(row);
                return (
                  <tr key={row.id}>
                    <td>{i + 1}</td>
                    <td>
                      <div className="dx-act">
                        <span className="dx-act__ico"><Icon name={row.actionType === 'send_email' ? 'mail' : 'tag'} size={18} /></span>
                        <span>{info.title}</span>
                      </div>
                    </td>
                    <td>
                      <div dir="auto">{info.who}</div>
                      {info.email && <div className="dx-sub" dir="ltr">{info.email}</div>}
                    </td>
                    <td><span className={`dx-risk dx-risk--${risk}`}>{d(`risk.${risk}`)}</span></td>
                    <td>
                      {timeAgo(row.createdAt, lang)}
                      {row.expired && <span className="dx-pill dx-pill--bad">{d('a.expired')}</span>}
                    </td>
                    <td>
                      <div className="dx-btns">
                        {canDecide && (
                          <>
                            <button type="button" className="dx-btn dx-btn--ok" disabled={busy || row.expired} onClick={() => open('approve', row)}>
                              {d('a.approve')}
                            </button>
                            <button type="button" className="dx-btn dx-btn--bad" disabled={busy} onClick={() => open('reject', row)}>
                              {d('a.reject')}
                            </button>
                          </>
                        )}
                        <button type="button" className="dx-btn" onClick={() => open('details', row)}>
                          {d('a.details')}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modal?.type === 'approve' && (
        <Modal
          title={d('confirm.title')}
          onClose={close}
          footer={
            <>
              <button type="button" className="dx-btn" onClick={close}>{d('cancel')}</button>
              <button type="button" className="dx-btn dx-btn--ok" disabled={busy || !canApprove} onClick={() => decide(a, 'approve')}>
                {busy ? d('working') : d('confirm.btn')}
              </button>
            </>
          }
        >
          <p>{d('confirm.text')}</p>
          <Preview approval={a} />
          {high && (
            <label className="dx-field">
              <span>{d('confirm.high', { word })}</span>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
            </label>
          )}
        </Modal>
      )}

      {modal?.type === 'reject' && (
        <Modal
          title={d('rej.title')}
          onClose={close}
          footer={
            <>
              <button type="button" className="dx-btn" onClick={close}>{d('cancel')}</button>
              <button type="button" className="dx-btn dx-btn--bad" disabled={busy || reason.trim().length < 3} onClick={() => decide(a, 'reject', reason.trim())}>
                {busy ? d('working') : d('rej.btn')}
              </button>
            </>
          }
        >
          <Preview approval={a} />
          <label className="dx-field">
            <span>{d('rej.reason')}</span>
            <textarea rows={3} maxLength={500} value={reason} placeholder={d('rej.placeholder')} onChange={(e) => setReason(e.target.value)} autoFocus />
          </label>
        </Modal>
      )}

      {modal?.type === 'details' && (
        <Modal title={d('det.title')} onClose={close} wide footer={<button type="button" className="dx-btn" onClick={close}>{d('close')}</button>}>
          <h4>{d('det.command')}</h4>
          <p dir="auto">{a.runPrompt}</p>
          <Preview approval={a} />
          <p className="dx-sub">
            {d('det.requested')}: {timeAgo(a.createdAt, lang)}
            {a.expiresAt ? ` · ${d('det.expires')}: ${new Date(a.expiresAt).toLocaleString(lang === 'ar' ? 'ar' : 'en')}` : ''}
          </p>
          <h4>{d('det.steps')}</h4>
          <Steps runId={a.runId} />
        </Modal>
      )}
    </section>
  );
}
