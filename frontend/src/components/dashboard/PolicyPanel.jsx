import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { useDash } from './dashText.js';
import { useDetailText } from './detailText.js';
import { useAgentText } from './agentText.js';
import { ruleText } from './rules.js';

const LEVELS = ['low', 'medium', 'high', 'critical'];

function RuleRow({ rule, editable, onSaved, notify }) {
  const { t } = useDetailText();
  const { d } = useDash();
  const { a } = useAgentText();
  const [form, setForm] = useState(rule);
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(rule), [rule]);

  const critical = rule.level === 'critical';
  const noAuto = critical || rule.level === 'high';
  const dirty = ['autoApprove', 'approvalsNeeded', 'minRole', 'needsManager'].some((k) => form[k] !== rule[k]);
  const label = rule.level === 'critical' ? a('risk.critical') : d(`risk.${rule.level}`);

  async function save() {
    setBusy(true);
    try {
      const r = await api.updatePolicy(rule.level, {
        autoApprove: form.autoApprove,
        approvalsNeeded: Number(form.approvalsNeeded),
        minRole: form.minRole,
        needsManager: form.needsManager,
      });
      onSaved(r.data);
      notify(t('pol.saved'));
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td>
        <span className={`dx-risk dx-risk--${rule.level}`}>{label}</span>
        <div className="dx-sub pol-desc">{ruleText(form, t)}</div>
        {rule.updatedBy && <div className="dx-sub pol-by">{t('pol.by', { who: rule.updatedBy })}</div>}
      </td>
      <td data-label={t('pol.auto')}>
        <input
          type="checkbox"
          aria-label={t('pol.auto')}
          checked={form.autoApprove}
          disabled={!editable || noAuto}
          title={noAuto ? t('pol.locked') : undefined}
          onChange={(e) => setForm({ ...form, autoApprove: e.target.checked })}
        />
      </td>
      <td data-label={t('pol.count')}>
        <select
          aria-label={t('pol.count')}
          value={form.approvalsNeeded}
          disabled={!editable || form.autoApprove}
          onChange={(e) => setForm({ ...form, approvalsNeeded: Number(e.target.value) })}
        >
          {[1, 2, 3, 4, 5].filter((n) => !critical || n >= 2).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </td>
      <td data-label={t('pol.minRole')}>
        <select
          aria-label={t('pol.minRole')}
          value={form.minRole}
          disabled={!editable || form.autoApprove}
          onChange={(e) => setForm({ ...form, minRole: e.target.value })}
        >
          {['reviewer', 'manager', 'admin'].map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
        </select>
      </td>
      <td data-label={t('pol.mgr')}>
        <input
          type="checkbox"
          aria-label={t('pol.mgr')}
          checked={form.needsManager}
          disabled={!editable || form.autoApprove || critical}
          title={critical ? t('pol.locked') : undefined}
          onChange={(e) => setForm({ ...form, needsManager: e.target.checked })}
        />
      </td>
      <td>
        {editable && (
          <button type="button" className="dx-btn dx-btn--ok" disabled={!dirty || busy} onClick={save}>{t('pol.save')}</button>
        )}
      </td>
    </tr>
  );
}

/** Approval rules per risk level. Admins edit; everyone else sees them read-only. */
export default function PolicyPanel({ notify }) {
  const { t } = useDetailText();
  const { isAdmin } = useAuth();
  const [rules, setRules] = useState(null);

  useEffect(() => {
    api.policy().then((r) => setRules(r.data)).catch(() => setRules([]));
  }, []);

  if (!rules) return null;
  const byLevel = Object.fromEntries(rules.map((r) => [r.level, r]));

  return (
    <section className="dx-card pol" id="approval-rules">
      <header className="pol-head">
        <div>
          <h2>{t('pol.title')}</h2>
          <p className="dx-sub">{t('pol.sub')}</p>
        </div>
        {!isAdmin && <span className="dx-note">{t('pol.readonly')}</span>}
      </header>
      <div className="pol-wrap">
        <table className="pol-table">
          <thead>
            <tr>
              <th>{t('pol.level')}</th>
              <th>{t('pol.auto')}</th>
              <th>{t('pol.count')}</th>
              <th>{t('pol.minRole')}</th>
              <th>{t('pol.mgr')}</th>
              <th aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {LEVELS.filter((l) => byLevel[l]).map((l) => (
              <RuleRow
                key={l}
                rule={byLevel[l]}
                editable={isAdmin}
                notify={notify}
                onSaved={(nr) => setRules(rules.map((r) => (r.level === nr.level ? nr : r)))}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
