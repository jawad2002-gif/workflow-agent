import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { useAccessText } from './accessText.js';
import '../history/history.css';
import './access.css';

const BLANK_USER = { name: '', email: '', role: 'viewer', password: '' };
const BLANK_KEY = { name: '', service: '', secret: '' };

export default function Access({ notify }) {
  const { x, locale } = useAccessText();
  const { user, can } = useAuth();
  const [users, setUsers] = useState([]);
  const [keys, setKeys] = useState([]);
  const [roles, setRoles] = useState(null);
  const [nu, setNu] = useState(BLANK_USER);
  const [nk, setNk] = useState(BLANK_KEY);
  const [pw, setPw] = useState({});
  const [busy, setBusy] = useState(false);
  const allowed = can('users.manage');

  const fail = (e) => notify?.(e?.message && e.message !== 'NETWORK' ? e.message : x('err.generic'), 'error');

  const load = useCallback(async () => {
    try {
      const [u, k, r] = await Promise.all([api.accessUsers(), api.accessKeys(), api.accessRoles()]);
      setUsers(u.data);
      setKeys(k.data);
      setRoles(r.data);
    } catch (e) {
      fail(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (allowed) load(); }, [allowed, load]);

  if (!allowed) return <p className="dx-note">{x('x.denied')}</p>;

  async function run(fn, okText) {
    setBusy(true);
    try {
      await fn();
      if (okText) notify?.(okText, 'success');
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const fmt = (d) => new Date(d).toLocaleDateString(locale);

  return (
    <section className="hs ax">
      <header>
        <h2>{x('x.title')}</h2>
        <p className="dx-sub">{x('x.sub')}</p>
      </header>

      <div className="hs-table dx-card">
        <h3>{x('x.users')}</h3>
        <table>
          <thead><tr><th>{x('x.name')}</th><th>{x('x.role')}</th><th>{x('x.status')}</th><th /></tr></thead>
          <tbody>
            {users.map((u) => {
              const me = u.id === user?.id;
              return (
                <tr key={u.id} className="hs-row--plain">
                  <td>
                    <strong>{u.name}</strong> {me && <span className="dx-sub">{x('x.you')}</span>}
                    <div className="dx-sub" dir="ltr">{u.email}</div>
                  </td>
                  <td>
                    <select value={u.role} disabled={me || busy} aria-label={x('x.role')}
                      onChange={(e) => {
                        const role = e.target.value;
                        if (!window.confirm(x('x.confirmRole', { name: u.name, role: x(`role.${role}`) }))) return;
                        run(() => api.accessUpdateUser(u.id, { role }), x('x.saved'));
                      }}>
                      {roles?.roles.map((r) => <option key={r} value={r}>{x(`role.${r}`)}</option>)}
                    </select>
                  </td>
                  <td><span className={`hs-st ${u.active ? 'hs-st--completed' : 'hs-st--failed'}`}>{u.active ? x('x.active') : x('x.off')}</span></td>
                  <td>
                    <div className="hs-acts">
                      {!me && (
                        <button className="hs-btn" disabled={busy}
                          onClick={() => {
                            if (!window.confirm(x(u.active ? 'x.confirmOff' : 'x.confirmOn', { name: u.name }))) return;
                            run(() => api.accessUpdateUser(u.id, { active: !u.active }), x('x.saved'));
                          }}>
                          {u.active ? x('x.turnOff') : x('x.turnOn')}
                        </button>
                      )}
                      <input type="password" className="ax-pw" placeholder={x('x.reset')} aria-label={x('x.reset')} dir="ltr"
                        value={pw[u.id] ?? ''} onChange={(e) => setPw((p) => ({ ...p, [u.id]: e.target.value }))} />
                      <button className="hs-btn" disabled={busy || (pw[u.id] ?? '').length < 8}
                        onClick={() => run(async () => { await api.accessResetPassword(u.id, pw[u.id]); setPw((p) => ({ ...p, [u.id]: '' })); }, x('x.resetDone'))}>
                        {x('x.resetBtn')}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <h3>{x('x.add')}</h3>
        <form className="ax-form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.accessCreateUser(nu); setNu(BLANK_USER); }, x('x.created')); }}>
          <input required placeholder={x('x.name')} aria-label={x('x.name')} value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} />
          <input required type="email" placeholder={x('x.email')} aria-label={x('x.email')} dir="ltr" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
          <select value={nu.role} aria-label={x('x.role')} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
            {roles?.roles.map((r) => <option key={r} value={r}>{x(`role.${r}`)}</option>)}
          </select>
          <input required type="password" minLength={8} placeholder={x('x.password')} aria-label={x('x.password')} dir="ltr" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
          <button className="hs-btn hs-btn--primary" disabled={busy}>{x('x.create')}</button>
        </form>
      </div>

      {roles && (
        <div className="hs-table dx-card">
          <h3>{x('x.matrix')}</h3>
          <table className="ax-matrix">
            <thead>
              <tr><th />{roles.roles.map((r) => <th key={r}>{x(`role.${r}`)}</th>)}</tr>
            </thead>
            <tbody>
              {roles.permissions.map((p) => (
                <tr key={p} className="hs-row--plain">
                  <td>{x(`perm.${p}`)}</td>
                  {roles.roles.map((r) => (
                    <td key={r} className="ax-c" aria-label={roles.matrix[r].includes(p) ? 'yes' : 'no'}>{roles.matrix[r].includes(p) ? '✓' : '–'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="hs-table dx-card">
        <h3>{x('x.keys')}</h3>
        <p className="dx-sub">{x('x.keysHelp')}</p>
        {keys.length === 0 && <p className="hs-empty">{x('x.keyNone')}</p>}
        {keys.length > 0 && (
          <table>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id} className="hs-row--plain">
                  <td><strong>{k.name}</strong> <span className="hs-wf">{k.service}</span>
                    <div className="dx-sub">{x('x.keyEnds')} <span dir="ltr">••••{k.last4}</span> · {fmt(k.createdAt)} · {x('x.by')} {k.createdBy}</div></td>
                  <td>{k.revokedAt
                    ? <span className="hs-st hs-st--failed">{x('x.revoked')}</span>
                    : <button className="hs-btn" disabled={busy} onClick={() => run(() => api.accessRevokeKey(k.id), x('x.keyGone'))}>{x('x.revoke')}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form className="ax-form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.accessCreateKey(nk); setNk(BLANK_KEY); }, x('x.keyAdded')); }}>
          <input required placeholder={x('x.keyName')} aria-label={x('x.keyName')} value={nk.name} onChange={(e) => setNk({ ...nk, name: e.target.value })} />
          <input required placeholder={x('x.keyService')} aria-label={x('x.keyService')} dir="ltr" value={nk.service} onChange={(e) => setNk({ ...nk, service: e.target.value })} />
          <input required type="password" minLength={8} autoComplete="off" placeholder={x('x.keySecret')} aria-label={x('x.keySecret')} dir="ltr" value={nk.secret} onChange={(e) => setNk({ ...nk, secret: e.target.value })} />
          <button className="hs-btn hs-btn--primary" disabled={busy}>{x('x.keySave')}</button>
        </form>
      </div>
    </section>
  );
}