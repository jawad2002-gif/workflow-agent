import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { timeAgo } from '../../approvalText.js';
import { useDash } from './dashText.js';
import { useDetailText } from './detailText.js';
import { useAgentText } from './agentText.js';
import { RiskAssessment, AgentBadge } from './AgentRun.jsx';
import { Preview } from './ApprovalCenter.jsx';
import Modal from './Modal.jsx';
import { ruleOf, ruleText, approveBlock, canReject } from './rules.js';
import './detail.css';

const TABS = ['overview', 'evidence', 'edit', 'ask', 'activity'];

// Which rule applies, how far along it is, and who has approved so far.
function RuleCard({ detail }) {
  const { t, lang } = useDetailText();
  const rule = ruleOf(detail);
  const p = detail.progress ?? { approved: 0, needed: rule.approvalsNeeded, voters: [] };
  return (
    <div className="rt-card">
      <div className="rt-card__head">
        <strong>{t('rule.title')}</strong>
        <span>{detail.autoApproved ? t('rule.auto') : ruleText(rule, t)}</span>
      </div>
      {!detail.autoApproved && (
        <>
          <div className="rt-steps" aria-label={t('rule.progress', { a: p.approved, n: p.needed })}>
            {Array.from({ length: p.needed }, (_, i) => (
              <i key={i} className={i < p.approved ? 'is-on' : ''} />
            ))}
          </div>
          <div className="rt-meta">
            <span>{t('rule.progress', { a: p.approved, n: p.needed })}</span>
            {p.needsManager && !p.managerVoted && <span className="rt-warn">{t('rule.waitMgr')}</span>}
            {p.complete && <span className="rt-ok">{t('rule.done')}</span>}
          </div>
          {p.voters.length > 0 && (
            <ul className="rt-voters">
              {p.voters.map((v) => (
                <li key={v.email}>✓ <b>{v.name}</b> · {t(`role.${v.role}`)} · <span className="dx-sub">{new Date(v.at).toLocaleString(lang === 'ar' ? 'ar-u-nu-latn' : 'en')}</span></li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function Confidence({ c }) {
  const { t } = useDetailText();
  return (
    <div className={`apd-conf apd-conf--${c.level}`}>
      <div className="apd-conf__head">
        <strong>{t('conf.title')}</strong>
        <span className="apd-conf__level">{t(`conf.${c.level}`)}</span>
        <span className="apd-conf__score" dir="ltr">{c.score}/100</span>
      </div>
      <div className="apd-bar" aria-hidden="true"><i style={{ width: `${c.score}%` }} /></div>
      <p className="dx-sub">{t('conf.how')}</p>
      <ul className="apd-factors">
        {c.factors.map((f) => (
          <li key={f.key}>
            <span>{t(`conf.f.${f.key}`, f.params)}</span>
            <b className={f.key === 'base' ? '' : f.delta >= 0 ? 'is-up' : 'is-down'} dir="ltr">
              {f.key === 'base' ? f.delta : `${f.delta > 0 ? '+' : ''}${f.delta}`}
            </b>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Evidence({ items, onStep }) {
  const { t } = useDetailText();
  return (
    <>
      <p className="dx-sub">{t('ev.note')}</p>
      <div className="apd-evgrid">
        {items.map((e) => (
          <section key={e.key} className="apd-ev">
            <h5>{t(`ev.${e.key}`)}</h5>
            <dl>
              {e.rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{t(`row.${k}`)}</dt>
                  <dd dir="auto">{String(v ?? '—')}</dd>
                </div>
              ))}
            </dl>
            {e.steps.length > 0 && (
              <div className="apd-steps">
                {e.steps.map((s) => (
                  <button type="button" key={s.stepIndex} className="apd-steplink" onClick={() => onStep(s)} title={s.tool}>
                    {t('ev.step', { n: s.stepIndex })} · <span dir="ltr">{s.tool}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

function EditForm({ detail, canEdit, onSaved, notify }) {
  const { t } = useDetailText();
  const { d } = useDash();
  const p = detail.preview;
  const [form, setForm] = useState(() =>
    p?.kind === 'email' ? { subject: p.subject, body: p.body } : p?.kind === 'discount' ? { percent: p.percent, reason: p.reason } : null,
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  if (!form) return <p className="dx-sub">{t('edit.none')}</p>;
  if (!canEdit) return <p className="dx-note">{t('edit.readonly')}</p>;
  const set = (k) => (e) => setForm({ ...form, [k]: k === 'percent' ? Number(e.target.value) : e.target.value });

  async function save() {
    setBusy(true);
    setMsg('');
    try {
      const r = await api.editApproval(detail.id, form);
      setMsg(t('edit.saved', { level: d(`risk.${r.data.risk.level}`), score: r.data.risk.score }));
      onSaved(r.data);
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="apd-edit">
      <p className="dx-sub">{t('edit.note')}</p>
      {p.kind === 'email' ? (
        <>
          <label className="dx-field"><span>{t('edit.subject')}</span><input dir="auto" maxLength={200} value={form.subject} onChange={set('subject')} /></label>
          <label className="dx-field"><span>{t('edit.body')}</span><textarea dir="auto" rows={9} maxLength={5000} value={form.body} onChange={set('body')} /></label>
        </>
      ) : (
        <>
          <label className="dx-field"><span>{t('edit.percent')}</span><input type="number" min={1} max={20} value={form.percent} onChange={set('percent')} /></label>
          <label className="dx-field"><span>{t('edit.reason')}</span><input dir="auto" maxLength={200} value={form.reason} onChange={set('reason')} /></label>
        </>
      )}
      <div className="apd-row">
        <button type="button" className="dx-btn dx-btn--ok" disabled={busy} onClick={save}>{busy ? d('working') : t('edit.save')}</button>
        {msg && <span className="apd-ok" role="status">{msg}</span>}
      </div>
      {detail.original && (
        <details className="apd-orig">
          <summary>{t('edit.original')}</summary>
          {Object.entries(detail.original).map(([k, v]) => (
            <div key={k}><b>{t(`edit.${k}`)}:</b> <span dir="auto" className="apd-pre">{String(v)}</span></div>
          ))}
        </details>
      )}
    </div>
  );
}

function Ask({ detail, canAsk, onAsked, notify }) {
  const { t } = useDetailText();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const thread = detail.notes.filter((n) => n.kind === 'question' || n.kind === 'answer');
  const box = useRef(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [thread.length, busy]);

  async function send(question) {
    if (question.trim().length < 3) return;
    setBusy(true);
    try {
      await api.askAgents(detail.id, question.trim());
      setQ('');
      await onAsked();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="apd-ask">
      <h5>{t('ask.title')}</h5>
      <div className="apd-thread" ref={box}>
        {thread.length === 0 && <p className="dx-sub">{t('ask.empty')}</p>}
        {thread.map((n) => (
          <div key={n.id} className={`apd-msg apd-msg--${n.kind}`}>
            <div className="apd-msg__who">{n.kind === 'answer' ? <AgentBadge agent="analysis" /> : <span dir="ltr">{n.author}</span>}</div>
            <div dir="auto">{n.body}</div>
          </div>
        ))}
        {busy && <div className="apd-msg apd-msg--answer"><AgentBadge agent="analysis" /> <span className="dx-sub">{t('ask.thinking')}</span></div>}
      </div>
      {canAsk && (
        <>
          <div className="apd-chips">
            {['ask.ex1', 'ask.ex2', 'ask.ex3', 'ask.ex4'].map((k) => (
              <button type="button" key={k} className="apd-chip" disabled={busy} onClick={() => send(t(k))}>{t(k)}</button>
            ))}
          </div>
          <form className="apd-row" onSubmit={(e) => { e.preventDefault(); send(q); }}>
            <input className="apd-input" dir="auto" maxLength={500} value={q} placeholder={t('ask.placeholder')} onChange={(e) => setQ(e.target.value)} />
            <button type="submit" className="dx-btn dx-btn--ok" disabled={busy || q.trim().length < 3}>{t('ask.send')}</button>
          </form>
        </>
      )}
    </div>
  );
}

function Activity({ detail, canPost, onPosted, notify }) {
  const { t, lang } = useDetailText();
  const { d } = useDash();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const line = (n) => {
    if (n.kind === 'edit') {
      const fields = n.details.fields.map((f) => t(`edit.${f}`)).join(', ');
      const r = n.details.risk;
      return `${t('act.edit', { fields })}${r?.from ? ` · ${t('act.riskChange', { from: d(`risk.${r.from}`), to: d(`risk.${r.to}`) })}` : ''}`;
    }
    if (n.kind === 'assignment') return n.details.to ? t('act.assign', { to: n.details.to.name }) : t('act.unassign');
    if (n.kind === 'question') return t('act.question');
    return '';
  };

  async function post(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api.commentApproval(detail.id, text.trim());
      setText('');
      await onPosted();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="apd-activity">
      {detail.notes.length === 0 && <p className="dx-sub">{t('act.empty')}</p>}
      <ol className="apd-feed">
        {detail.notes.map((n) => (
          <li key={n.id} className={`apd-feed__${n.kind}`}>
            <div className="apd-feed__meta">
              {n.kind === 'answer' ? <AgentBadge agent="analysis" /> : <b dir="ltr">{n.author}</b>}
              <span>{line(n)}</span>
              <span className="dx-sub">{timeAgo(n.createdAt, lang)}</span>
            </div>
            {n.body && <div className="apd-pre" dir="auto">{n.body}</div>}
          </li>
        ))}
      </ol>
      {canPost && (
        <form className="apd-row" onSubmit={post}>
          <input className="apd-input" dir="auto" maxLength={1000} value={text} placeholder={t('act.comment')} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="dx-btn" disabled={busy || !text.trim()}>{t('act.post')}</button>
        </form>
      )}
    </div>
  );
}

function Assign({ detail, canAssign, onAssigned, notify }) {
  const { t } = useDetailText();
  const { user } = useAuth();
  const [people, setPeople] = useState(null);
  const [pick, setPick] = useState(detail.assignedTo?.id ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canAssign) return;
    api.assignees().then((r) => setPeople(r.data)).catch(() => setPeople([]));
  }, [canAssign]);
  useEffect(() => setPick(detail.assignedTo?.id ?? ''), [detail.assignedTo?.id]);

  if (!canAssign || !people) {
    return (
      <div className="apd-assign">
        <span className="dx-sub">{t('as.label')}:</span> <b>{detail.assignedTo?.name ?? t('as.nobody')}</b>
      </div>
    );
  }

  async function save() {
    setBusy(true);
    try {
      await api.assignApproval(detail.id, pick || null);
      await onAssigned();
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="apd-assign">
      <label htmlFor="apd-assignee" className="dx-sub">{t('as.label')}</label>
      <select id="apd-assignee" value={pick} onChange={(e) => setPick(e.target.value)} disabled={busy}>
        <option value="">{t('as.nobody')}</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} {p.id === user?.id ? t('as.me') : ''} · {p.role} · {t('as.open', { n: p.openAssigned })}
          </option>
        ))}
      </select>
      <button type="button" className="dx-btn" disabled={busy || pick === (detail.assignedTo?.id ?? '')} onClick={save}>{t('as.save')}</button>
    </div>
  );
}

/** Full approval screen: confidence, reasoning, evidence, edit, ask the agents, assign and activity. */
export default function ApprovalDetail({ approvalId, canDecide, onClose, onApprove, onReject, onChanged, notify }) {
  const { t } = useDetailText();
  const { d, lang } = useDash();
  const { a } = useAgentText();
  const { user } = useAuth();
  const [detail, setDetail] = useState(null);
  const [tab, setTab] = useState('overview');
  const [stepView, setStepView] = useState(null);

  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const load = useCallback(async () => {
    try {
      const r = await api.approval(approvalId);
      setDetail(r.data);
    } catch (err) {
      notifyRef.current(err.message);
    }
  }, [approvalId]);
  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    await load();
    onChanged?.();
  };

  if (!detail) {
    return <Modal title={d('det.title')} onClose={onClose} wide className="dx-modal__box--detail"><p className="dx-sub">{t('loading')}</p></Modal>;
  }

  const pending = detail.status === 'pending';
  const blocked = detail.assignedTo && user?.role !== 'admin' && detail.assignedTo.id !== user?.id;
  const canAct = canDecide && pending && !blocked && canReject(user, detail);
  const block = approveBlock(user, detail);
  const rule = ruleOf(detail);
  const multi = rule.approvalsNeeded > 1;
  const insight = detail.insight;

  async function openStep(s) {
    const r = await api.trace(detail.runId).catch(() => null);
    const st = r?.data?.steps?.find((x) => x.stepIndex === s.stepIndex);
    setStepView(st ?? { toolName: s.tool, stepIndex: s.stepIndex });
  }

  return (
    <Modal
      title={d('det.title')}
      onClose={onClose}
      wide
      className="dx-modal__box--detail"
      footer={
        <>
          <button type="button" className="dx-btn" onClick={onClose}>{d('close')}</button>
          {canAct && (
            <>
              <button type="button" className="dx-btn dx-btn--bad" onClick={() => onReject(detail)}>{d('a.reject')}</button>
              <button type="button" className="dx-btn dx-btn--ok" disabled={detail.expired || Boolean(block)} onClick={() => onApprove(detail)}>
                {multi ? t('rule.addMine', { a: (detail.progress?.approved ?? 0) + 1, n: rule.approvalsNeeded }) : d('a.approve')}
              </button>
            </>
          )}
        </>
      }
    >
      <div className="apd-top">
        <div className="apd-chipsline">
          {insight && <span className={`apd-tag apd-conf--${insight.confidence.level}`}>{t('conf.title')} {insight.confidence.score}</span>}
          {detail.risk && <span className={`dx-risk dx-risk--${detail.risk.level}`}>{detail.risk.level === 'critical' ? a('risk.critical') : d(`risk.${detail.risk.level}`)} · {detail.risk.score}</span>}
          {detail.editedAt && <span className="apd-tag">{t('chip.edited')}</span>}
          {detail.expired && <span className="dx-pill dx-pill--bad">{d('a.expired')}</span>}
        </div>
        <Assign detail={detail} canAssign={canDecide && pending && !blocked} onAssigned={refresh} notify={notify} />
      </div>
      {pending && canDecide && !blocked && block && (
        <p className="dx-note">{t(block, { role: t(`role.${rule.minRole}`) })}</p>
      )}
      {blocked && <p className="dx-note">{t('as.label')}: {detail.assignedTo.name}. {d('a.readonly')}</p>}

      <div className="apd-tabs" role="tablist">
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => setTab(k)}>
            {t(`tab.${k}`)}
            {k === 'activity' && detail.notes.length > 0 && <span className="apd-count">{detail.notes.length}</span>}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="apd-pane">
          <h4>{d('det.command')}</h4>
          <p dir="auto">{detail.runPrompt}</p>
          <Preview approval={detail} />
          <RuleCard detail={detail} />
          {insight && (
            <div className="apd-two">
              <Confidence c={insight.confidence} />
              <div className="apd-why">
                <h5>{t('why.title')}</h5>
                <ol>
                  {insight.reasoning.map((r, i) => <li key={i} dir="auto">{t(`why.${r.key}`, r.params)}</li>)}
                </ol>
                {insight.findings && (
                  <details>
                    <summary>{t('why.findings')}</summary>
                    <div className="ag-findings" dir="auto">{insight.findings}</div>
                  </details>
                )}
              </div>
            </div>
          )}
          <RiskAssessment risk={detail.risk} />
          <p className="dx-sub">
            {d('det.requested')}: {timeAgo(detail.createdAt, lang)}
            {detail.expiresAt ? ` · ${d('det.expires')}: ${new Date(detail.expiresAt).toLocaleString(lang === 'ar' ? 'ar-u-nu-latn' : 'en')}` : ''}
          </p>
        </div>
      )}
      {tab === 'evidence' && insight && (
        <div className="apd-pane">
          <Evidence items={insight.evidence} onStep={openStep} />
          {stepView && (
            <div className="apd-stepview">
              <div className="apd-row"><b>{t('ev.step', { n: stepView.stepIndex })} · <span dir="ltr">{stepView.toolName}</span></b> <AgentBadge agent={stepView.agent} />
                <button type="button" className="dx-x" aria-label={d('close')} onClick={() => setStepView(null)}>×</button></div>
              {stepView.input && <pre dir="ltr">{JSON.stringify(stepView.input, null, 2)}</pre>}
              {stepView.output && <pre dir="ltr">{JSON.stringify(stepView.output, null, 2).slice(0, 3000)}</pre>}
            </div>
          )}
        </div>
      )}
      {tab === 'edit' && (
        <div className="apd-pane">
          {pending ? (
            <EditForm key={detail.editedAt ?? 'v0'} detail={detail} canEdit={canAct} onSaved={(nd) => { setDetail(nd); onChanged?.(); }} notify={notify} />
          ) : (
            <p className="dx-sub">{t('edit.none')}</p>
          )}
        </div>
      )}
      {tab === 'ask' && <div className="apd-pane"><Ask detail={detail} canAsk={canDecide} onAsked={load} notify={notify} /></div>}
      {tab === 'activity' && <div className="apd-pane"><Activity detail={detail} canPost={canDecide} onPosted={load} notify={notify} /></div>}
    </Modal>
  );
}
