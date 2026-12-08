import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { useNotifText } from './notifText.js';
import { useLive } from '../../live.js';
import { useCollabText } from '../collab/collabText.js';
import '../history/history.css';
import '../knowledge/knowledge.css';
import '../ops/ops.css';

export default function Notifications({ notify }) {
  const { n, locale } = useNotifText();
  const { c } = useCollabText();
  const { can } = useAuth();
  const isAdmin = can('apikeys.manage');
  const [prefs, setPrefs] = useState(null);
  const [status, setStatus] = useState(null);
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const fail = (e) => notify?.(e?.message && e.message !== 'NETWORK' ? e.message : n('err.generic'), 'error');

  const load = useCallback(async () => {
    try {
      const [p, l] = await Promise.all([api.notifPrefs(), api.notifLog()]);
      setPrefs(p.data);
      setLog(l.data);
      if (isAdmin) setStatus((await api.notifStatus()).data);
    } catch (e) { fail(e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);
  useEffect(() => { load(); }, [load]);
  useLive(load, { filter: (m) => m.type === 'audit' });

  async function save(body) {
    try { setPrefs((await api.setNotifPrefs(body)).data); notify?.(n('n.prefSaved'), 'success'); } catch (err) { fail(err); }
  }
  async function test() {
    setBusy(true);
    try {
      const r = (await api.notifTest()).data;
      notify?.(n('n.testDone', { p: r.provider, to: r.to }), 'success');
      await load();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  const when = (d) => new Date(d).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <section className="hs kn op">
      <header>
        <h2>{n('n.title')}</h2>
        <p className="dx-sub">{n('n.sub')}</p>
      </header>

      <div className="dx-card op-card">
        <h3>{n('n.mine')}</h3>
        <label className="kn-check">
          <input type="checkbox" checked={prefs?.notifyEmail ?? true} onChange={(e) => save({ notifyEmail: e.target.checked })} disabled={!prefs} /> {c('ev.master')}
        </label>
        {prefs && !prefs.notifyEmail && <p className="dx-note">{c('ev.masterOff')}</p>}
        <strong>{c('ev.title')}</strong>
        <div className="ev-list">
          {['approval_pending', 'approval_assigned', 'task_assigned', 'mention'].map((k) => (
            <label key={k} className="kn-check">
              <input type="checkbox" checked={prefs?.events?.[k] ?? true} disabled={!prefs} onChange={(e) => save({ events: { [k]: e.target.checked } })} /> {c(`ev.${k}`)}
            </label>
          ))}
        </div>
        <p className="dx-sub">{n('n.prefHelp')}</p>
      </div>

      {isAdmin && status && (
        <div className="dx-card op-card">
          <h3>{n('n.setup')}</h3>
          <p className="dx-note">{n(`n.mode.${status.provider}`)}</p>
          <p className="dx-sub" dir="ltr">
            {n('n.from')}: {status.from ?? '-'} · {n('n.key')}: {status.keyReady ? n('n.keyReady') : n('n.keyMissing')}
          </p>
          <div className="hs-acts"><button className="hs-btn hs-btn--primary" disabled={busy} onClick={test}>{n('n.test')}</button></div>
          {status.provider === 'simulated' && (
            <div>
              <strong>{n('n.howTitle')}</strong>
              <p className="dx-sub">{n('n.how1')}<br />{n('n.how2')}<br />{n('n.how3')}</p>
            </div>
          )}
        </div>
      )}

      <div className="hs-table dx-card">
        <h3 style={{ padding: '12px 14px 0' }}>{n('n.logTitle')}</h3>
        {log.length === 0 ? <p className="hs-empty">{n('n.logEmpty')}</p> : (
          <div className="op-scroll">
            <table>
              <thead><tr><th>{n('n.col.to')}</th><th>{n('n.col.what')}</th><th>{n('n.col.status')}</th><th>{n('n.col.date')}</th></tr></thead>
              <tbody>
                {log.map((l) => (
                  <tr key={l.id} className="hs-row--plain">
                    <td dir="ltr">{l.to}</td>
                    <td dir="auto"><strong>{n(`n.kind.${l.kind}`)}</strong><div className="dx-sub">{l.subject}{l.error ? ` — ${l.error}` : ''}</div></td>
                    <td><span className={`hs-st ${l.status === 'failed' ? 'hs-st--failed' : l.status === 'queued' ? 'hs-st--running' : 'hs-st--completed'}`}>{n(`n.st.${l.status}`)}</span></td>
                    <td className="hs-nowrap">{when(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}