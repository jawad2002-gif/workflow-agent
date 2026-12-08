import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { useLive } from '../../live.js';
import { useCollabText } from './collabText.js';
import './collab.css';

// Comment thread for a run or a task. Shared by both. Updates by itself when a teammate comments.
export default function Comments({ entityType, entityId, notify }) {
  const { c, locale } = useCollabText();
  const { user, can } = useAuth();
  const canPost = can('run.start');
  const [list, setList] = useState([]);
  const [people, setPeople] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const fail = (e) => notify?.(e?.message && e.message !== 'NETWORK' ? e.message : '', 'error');

  const load = useCallback(async () => {
    try { setList((await api.comments(entityType, entityId)).data); } catch (e) { fail(e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityType, entityId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (canPost) api.people().then((r) => setPeople(r.data.filter((p) => p.mentionable))).catch(() => {}); }, [canPost]);
  useLive(load, { filter: (m) => m.type === 'comment' && m.entityId === entityId });

  async function post(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try { await api.addComment({ entityType, entityId, body: text.trim() }); setText(''); await load(); } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function remove(id) {
    if (!window.confirm(c('c.confirmDelete'))) return;
    try { await api.deleteComment(id); await load(); } catch (e) { fail(e); }
  }
  const mention = (handle) => { if (handle) setText((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}@${handle} `); };

  // Highlight the @names that were really recognised.
  const render = (cm) => {
    const known = new Set(cm.mentions.map((m) => m.handle));
    return cm.body.split(/(@[a-z0-9][a-z0-9._-]*)/gi).map((part, i) => (
      part.startsWith('@') && known.has(part.slice(1).toLowerCase().replace(/[._-]+$/, '')) ? <b key={i} className="cm-mention">{part}</b> : part
    ));
  };

  return (
    <div className="cm">
      <h3>{c('c.title')}</h3>
      {list.length === 0 && <p className="dx-sub">{c('c.empty')}</p>}
      <ol className="cm-list">
        {list.map((cm) => (
          <li key={cm.id}>
            <div className="cm-meta">
              <b dir="ltr">{cm.authorName}</b>
              <span className="dx-sub">{new Date(cm.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</span>
              {canPost && (cm.authorId === user?.id || user?.role === 'admin') && (
                <button type="button" className="cm-del" onClick={() => remove(cm.id)}>{c('c.delete')}</button>
              )}
            </div>
            <div className="cm-body" dir="auto">{render(cm)}</div>
          </li>
        ))}
      </ol>
      {canPost ? (
        <form className="cm-form" onSubmit={post}>
          <input dir="auto" maxLength={1000} value={text} placeholder={c('c.ph')} aria-label={c('c.ph')} onChange={(e) => setText(e.target.value)} />
          <select value="" aria-label={c('c.mention')} onChange={(e) => mention(e.target.value)}>
            <option value="">{c('c.mention')}</option>
            {people.filter((p) => p.id !== user?.id).map((p) => <option key={p.id} value={p.handle}>{p.name}</option>)}
          </select>
          <button className="hs-btn hs-btn--primary" disabled={busy || !text.trim()}>{c('c.post')}</button>
        </form>
      ) : <p className="dx-sub">{c('c.readonly')}</p>}
      {canPost && <p className="dx-sub">{c('c.hint')}</p>}
    </div>
  );
}