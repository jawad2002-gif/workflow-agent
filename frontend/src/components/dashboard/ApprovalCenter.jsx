import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useApprovalText, timeAgo } from '../../approvalText.js';
import { useDash } from './dashText.js';
import { Icon } from './Icon.jsx';
import Modal from './Modal.jsx';
import { useAgentText } from './agentText.js';
import { useDetailText } from './detailText.js';
import { useAuth } from '../../auth.jsx';
import ApprovalDetail from './ApprovalDetail.jsx';
import { ruleOf, needLabel, ruleText, approveBlock, canReject } from './rules.js';
import './detail.css';

// Risk level from the Risk Agent (fixed rules on the server). Older approvals have none, so guess from the action.
export function riskOf(a) {
  if (a.risk?.level) return a.risk.level;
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
  if (a.actionType === 'send_to_system') {
    return { title: d('act.webhook', { n: p?.system ?? a.payload?.input?.system ?? '?' }), who: p?.event ?? a.payload?.input?.event ?? '', email: '' };
  }
  return { title: d('act.other'), who: a.payload?.description ?? a.actionType, email: '' };
}

export function Preview({ approval }) {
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
  if (p?.kind === 'webhook') {
    return (
      <div className="dx-preview">
        <dl>
          <dt>{d('f.system')}</dt>
          <dd dir="ltr">{p.system}{p.path && p.path !== '/' ? p.path : ''}</dd>
          <dt>{d('f.event')}</dt>
          <dd dir="ltr">{p.event}</dd>
          <dt>{d('f.reason')}</dt>
          <dd dir="auto">{p.reason}</dd>
        </dl>
        <pre dir="ltr">{JSON.stringify(p.data, null, 2)}</pre>
      </div>
    );
  }
  return <div className="dx-preview"><p>{approval.payload?.description ?? approval.actionType}</p></div>;
}

// Text shown in the "Reason" column: what the agent gave as the reason, or the email subject.
function reasonOf(a) {
  const p = a.preview;
  if (p?.kind === 'discount') return p.reason ?? '';
  if (p?.kind === 'email') return p.subject ?? '';
  if (p?.kind === 'webhook') return p.reason ?? '';
  return a.payload?.input?.reason ?? a.payload?.description ?? a.runPrompt ?? '';
}

// Used by the search box: matches on action, customer, email, reason or the agent command.
export function matchesApproval(a, q, d) {
  if (!q) return true;
  const info = describeApproval(a, d);
  return [info.title, info.who, info.email, reasonOf(a), a.runPrompt, a.id].some((v) => String(v ?? '').toLowerCase().includes(q));
}

const shortId = (id) => `#${String(id).replace(/-/g, '').slice(0, 4).toUpperCase()}`;

export default function ApprovalCenter({ items, total, canDecide, onDecided, notify, limit, onViewAll, filtered = false, highlightFirst = false }) {
  const { d, lang } = useDash();
  const { s } = useApprovalText();
  const { a: agentT } = useAgentText();
  const [modal, setModal] = useState(null); // { type: 'approve' | 'reject' | 'details', approval }
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const { t: dt } = useDetailText();
  const { user } = useAuth();
  const [mine, setMine] = useState(false);

  const visible = mine ? items.filter((x) => x.assignedTo?.id === user?.id) : items;
  const rows = limit ? visible.slice(0, limit) : visible;
  const count = total ?? items.length;

  function open(type, approval) {
    setTyped('');
    setReason('');
    setModal({ type, approval });
  }
  const close = () => setModal(null);

  async function decide(approval, decision, why) {
    setBusy(true);
    try {
      const r = await api.decide(approval.id, decision, why);
      setModal(null);
      if (r?.data?.decision === 'vote_recorded') {
        notify(dt('rule.recorded', { a: r.data.progress.approved, n: r.data.progress.needed }));
      }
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
  const high = a ? ['high', 'critical'].includes(riskOf(a)) : false;
  const canApprove = !high || typed.trim().toLowerCase() === word.toLowerCase();

  return (
    <section className="dx-card dx-approvals" id="approvals">
      <header className="dx-ahead">
        <span className="dx-ahead__shield" aria-hidden="true">
          <svg width="34" height="38" viewBox="0 0 24 26">
            <path d="M12 1 2 4.5v7.3c0 6 4.2 10.5 10 12.2 5.8-1.7 10-6.2 10-12.2V4.5z" fill="currentColor" />
            <path d="M12 3.5 4.5 6.2v5.6c0 4.7 3.2 8.3 7.5 9.7 4.3-1.4 7.5-5 7.5-9.7V6.2z" className="dx-ahead__inner" />
            <path d="m8 12.5 3 3 5-5.5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <div>
          <h2>
            {d('a.title')} {count > 0 && <span className="dx-count">{count}</span>}
          </h2>
          <p>{d('a.sub')}</p>
        </div>
        {!limit && canDecide && (
          <div className="apd-seg" role="group">
            <button type="button" className={!mine ? 'is-on' : ''} aria-pressed={!mine} onClick={() => setMine(false)}>{dt('as.all')}</button>
            <button type="button" className={mine ? 'is-on' : ''} aria-pressed={mine} onClick={() => setMine(true)}>
              {dt('as.mine')} ({items.filter((x) => x.assignedTo?.id === user?.id).length})
            </button>
          </div>
        )}
        {onViewAll && (
          <button type="button" className="dx-viewall" onClick={onViewAll}>
            {d('a.viewAll')} <Icon name="arrow" size={16} />
          </button>
        )}
      </header>

      {!canDecide && <p className="dx-note">{d('a.readonly')}</p>}

      {rows.length === 0 ? (
        <p className="dx-empty">{filtered ? d('a.noMatch') : d('a.empty')}</p>
      ) : (
        <div className="dx-tablewrap">
          <table className="dx-table">
            <thead>
              <tr>
                <th>{d('a.num')}</th>
                <th>{d('a.action')}</th>
                <th>{d('a.reason')}</th>
                <th>{d('a.risk')}</th>
                <th>{d('a.requested')}</th>
                <th>{d('a.actions')}</th>
                <th aria-label={d('a.details')} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const info = describeApproval(row, d);
                const risk = riskOf(row);
                return (
                  <tr key={row.id} className={highlightFirst && i === 0 ? 'is-hl' : ''}>
                    <td className="dx-id" dir="ltr">{shortId(row.id)}</td>
                    <td>
                      <div className="dx-act">
                        <span className="dx-act__ico"><Icon name={row.actionType === 'send_email' ? 'mail' : row.actionType === 'send_to_system' ? 'send' : 'tag'} size={20} /></span>
                        <div>
                          <div>{info.title}</div>
                          {info.who && <div className="dx-sub" dir="auto">{info.who}</div>}
                          {(row.assignedTo || row.editedAt || row.noteCount > 0) && (
                            <div className="apd-under">
                              {row.assignedTo && (
                                <span className={`apd-mini ${row.assignedTo.id === user?.id ? 'apd-mini--me' : ''}`}>
                                  {row.assignedTo.id === user?.id ? dt('as.mine') : dt('as.to', { name: row.assignedTo.name })}
                                </span>
                              )}
                              {row.editedAt && <span className="apd-mini">{dt('chip.edited')}</span>}
                              {row.noteCount > 0 && <span className="apd-mini">{dt('chip.notes', { n: row.noteCount })}</span>}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="dx-reason" dir="auto" title={reasonOf(row)}>{reasonOf(row)}</td>
                    <td>
                      <span className={`dx-risk dx-risk--${risk}`} title={row.risk ? `${row.risk.score}/100` : undefined}>{risk === 'critical' ? agentT('risk.critical') : d(`risk.${risk}`)}</span>
                      <div className="rt-need" title={ruleText(ruleOf(row), dt)}>
                        {needLabel(ruleOf(row), dt)}
                        {ruleOf(row).approvalsNeeded > 1 && <b dir="ltr"> {row.progress?.approved ?? 0}/{ruleOf(row).approvalsNeeded}</b>}
                      </div>
                    </td>
                    <td className="dx-time">
                      {timeAgo(row.createdAt, lang)}
                      {row.expired && <span className="dx-pill dx-pill--bad">{d('a.expired')}</span>}
                    </td>
                    <td>
                      {canDecide && !(row.assignedTo && user?.role !== 'admin' && row.assignedTo.id !== user?.id) ? (
                        <div className="dx-btns">
                          <button type="button" className="dx-b dx-b--ok" disabled={busy || row.expired || Boolean(approveBlock(user, row))} title={approveBlock(user, row) ? dt(approveBlock(user, row), { role: dt(`role.${ruleOf(row).minRole}`) }) : undefined} onClick={() => open('approve', row)}>
                            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#fff" fillOpacity=".92" /><path d="m7.5 12.3 3 3 6-6.3" stroke="#169a52" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                            {d('a.approve')}
                          </button>
                          <button type="button" className="dx-b dx-b--bad" disabled={busy || !canReject(user, row)} onClick={() => open('reject', row)}>
                            <Icon name="x" size={14} stroke={3} />
                            {d('a.reject')}
                          </button>
                        </div>
                      ) : (
                        <span className="dx-sub">-</span>
                      )}
                    </td>
                    <td>
                      <button type="button" className="dx-b dx-b--det" onClick={() => open('details', row)}>
                        {d('a.details')}
                      </button>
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
          <p className="rt-line"><b>{dt('rule.title')}:</b> {ruleText(ruleOf(a), dt)}
            {ruleOf(a).approvalsNeeded > 1 && <> · {dt('rule.progress', { a: (a.progress?.approved ?? 0) + 1, n: ruleOf(a).approvalsNeeded })}</>}</p>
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
        <ApprovalDetail
          approvalId={a.id}
          canDecide={canDecide}
          onClose={close}
          onApprove={(det) => open('approve', det)}
          onReject={(det) => open('reject', det)}
          onChanged={onDecided}
          notify={notify}
        />
      )}
    </section>
  );
}
