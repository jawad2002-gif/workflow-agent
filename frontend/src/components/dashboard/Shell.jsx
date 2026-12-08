import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../auth.jsx';
import { useAuthText } from '../../authText.js';
import { useLang } from '../../i18n.jsx';
import { useDash } from './dashText.js';
import { Icon, Logo } from './Icon.jsx';
import DashboardView from './DashboardView.jsx';
import AgentsView from './AgentsView.jsx';
import Builder from '../builder/Builder.jsx';
import { useBuilderText } from '../builder/builderText.js';
import PolicyPanel from './PolicyPanel.jsx';
import { useAgentText } from './agentText.js';
import ApprovalCenter, { matchesApproval } from './ApprovalCenter.jsx';
import NewWorkflowModal from './NewWorkflowModal.jsx';
import Runs from '../Runs.jsx';
import Analytics from '../Analytics.jsx';
import History from '../history/History.jsx';
import AuditLog from '../history/AuditLog.jsx';
import Access from '../access/Access.jsx';
import Knowledge from '../knowledge/Knowledge.jsx';
import { useKnowledgeText } from '../knowledge/knowledgeText.js';
import Ops from '../ops/Ops.jsx';
import { useOpsText } from '../ops/opsText.js';
import Notifications from '../notifications/Notifications.jsx';
import { useNotifText } from '../notifications/notifText.js';
import { useLiveStatus } from '../../live.js';
import { useCollabText } from '../collab/collabText.js';
import '../collab/collab.css';
import { useAccessText } from '../access/accessText.js';
import { useHistoryText } from '../history/historyText.js';
import CustomerCard from '../CustomerCard.jsx';
import './dashboard.css';

const THEME_KEY = 'wa-dash-theme';

function initialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'light';
}

// Your photo is shown for the admin account; other users get their initials.
function Avatar({ user, size = 40, online = false }) {
  const [broken, setBroken] = useState(false);
  const initials = (user?.name ?? '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const photo = user?.role === 'admin' && !broken;
  return (
    <span className="dx-avatar" style={{ width: size, height: size }}>
      {photo ? <img src="/jawad.jpg" alt="" onError={() => setBroken(true)} /> : <span style={{ fontSize: size * 0.38 }}>{initials}</span>}
      {online && <i className="dx-avatar__dot" />}
    </span>
  );
}

function UserMenu({ user, onLogout, logoutLabel, roleLabel, menuLabel }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="dx-user" ref={ref}>
      <button type="button" className="dx-user__btn" aria-haspopup="menu" aria-expanded={open} aria-label={menuLabel} onClick={() => setOpen((v) => !v)}>
        <Avatar user={user} size={42} />
        <span className="dx-user__name">{user?.name}</span>
        <Icon name="chevron" size={16} />
      </button>
      {open && (
        <div className="dx-menu" role="menu">
          <div className="dx-menu__who">
            <strong>{user?.name}</strong>
            <span dir="ltr">{user?.email}</span>
            <span>{roleLabel}</span>
          </div>
          <button type="button" role="menuitem" onClick={onLogout}>
            <Icon name="logout" size={18} /> {logoutLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export default function Shell({ approvals, pendingTotal, runs, analytics, apiDown, checkedAt, reloadAll, notify, selectedId, onSelectRun }) {
  const { user, logout, canDecide, isAdmin } = useAuth();
  const { s } = useAuthText();
  const { lang, setLang, t } = useLang();
  const { d } = useDash();
  const [view, setView] = useState('dashboard');
  const [theme, setTheme] = useState(initialTheme);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');

  function chooseTheme(next) {
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* ignore */
    }
  }

  function go(next) {
    setView(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleCreated(id) {
    setCreating(false);
    if (id) onSelectRun(id);
    reloadAll();
    go('workflows');
  }

  const { a: agentT } = useAgentText();
  const { b: builderT } = useBuilderText();
  const { h: historyT } = useHistoryText();
  const { x: accessT } = useAccessText();
  const { k: knowT } = useKnowledgeText();
  const { o: opsT } = useOpsText();
  const { n: notifT } = useNotifText();
  const { c: collabT } = useCollabText();
  const liveStatus = useLiveStatus();
  const [historyRun, setHistoryRun] = useState(null);
  const nav = [
    { id: 'dashboard', icon: 'home', label: d('nav.dashboard') },
    { id: 'workflows', icon: 'flow', label: d('nav.workflows') },
    { id: 'approvals', icon: 'shield', label: d('nav.approvals'), badge: pendingTotal, accent: true },
    { id: 'agents', icon: 'robot', label: agentT('nav.agents') },
    { id: 'builder', icon: 'cpu', label: builderT('nav.builder') },
    { id: 'history', icon: 'clock', label: historyT('nav.history') },
    { id: 'knowledge', icon: 'search', label: knowT('nav.knowledge') },
    { id: 'ops', icon: 'server', label: opsT('nav.ops') },
    { id: 'notifications', icon: 'bell', label: notifT('nav.notifications') },
    { id: 'analytics', icon: 'chart', label: d('nav.analytics') },
    ...(isAdmin ? [{ id: 'audit', icon: 'file', label: d('nav.audit') }, { id: 'access', icon: 'shield', label: accessT('nav.access') }] : []),
  ];

  const approvalProps = { canDecide, onDecided: reloadAll, notify };
  const firstName = (user?.name ?? '').split(' ')[0];
  const q = query.trim().toLowerCase();
  const roleLabel = s(`role.${user?.role}`);

  return (
    <div className="dx" data-theme={theme}>
      <aside className="dx-side">
        <div className="dx-brand">
          <Logo size={46} />
          <strong>{d('brand')}</strong>
        </div>
        <p className="dx-tagline">{d('tagline').replace('. ', '.\n')}</p>

        <nav className="dx-nav" aria-label="Main">
          {nav.map((n) => (
            <button
              key={n.id}
              type="button"
              className={`${view === n.id ? 'is-active' : ''} ${n.accent && view !== n.id ? 'is-accent' : ''}`}
              aria-current={view === n.id ? 'page' : undefined}
              onClick={() => go(n.id)}
            >
              <Icon name={n.icon} size={24} stroke={1.7} />
              <span>{n.label}</span>
              {n.badge > 0 && <em className="dx-badge">{n.badge}</em>}
            </button>
          ))}
        </nav>

        <div className="dx-profile">
          <div className="dx-profile__row">
            <Avatar user={user} size={54} online />
            <div>
              <strong>{user?.name}</strong>
              <span>{roleLabel}</span>
            </div>
          </div>
          <button type="button" className="dx-logout" onClick={logout}>
            <Icon name="logout" size={20} /> {s('logout')}
          </button>
        </div>
      </aside>

      <div className="dx-main">
        <header className="dx-top">
          <label className="dx-search">
            <Icon name="search" size={22} />
            <input type="search" value={query} placeholder={d('search.placeholder')} onChange={(e) => setQuery(e.target.value)} aria-label={d('search.placeholder')} />
          </label>
          <div className="dx-top__right">
            <span className={`dx-live ${liveStatus === 'on' ? '' : 'is-off'}`} title={collabT(liveStatus === 'on' ? 'live.tip.on' : 'live.tip.off')}>{collabT(liveStatus === 'on' ? 'live.on' : 'live.off')}</span>
            <div className="dx-lang" role="group" aria-label="Language">
              <button type="button" lang="en" className={lang === 'en' ? 'is-active' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
              <button type="button" lang="ar" className={lang === 'ar' ? 'is-active' : ''} aria-pressed={lang === 'ar'} onClick={() => setLang('ar')}>ع</button>
            </div>
            <button type="button" className="dx-bell" aria-label={`${d('bell.label')}: ${pendingTotal}`} onClick={() => go('approvals')}>
              <Icon name="bell" size={26} stroke={1.7} />
              {pendingTotal > 0 && <em className="dx-badge">{pendingTotal}</em>}
            </button>
            <div className="dx-theme" role="group" aria-label={theme === 'dark' ? d('theme.toLight') : d('theme.toDark')}>
              <button type="button" className={theme === 'light' ? 'is-active' : ''} aria-pressed={theme === 'light'} aria-label={d('theme.toLight')} onClick={() => chooseTheme('light')}>
                <Icon name="sun" size={22} />
              </button>
              <button type="button" className={theme === 'dark' ? 'is-active' : ''} aria-pressed={theme === 'dark'} aria-label={d('theme.toDark')} onClick={() => chooseTheme('dark')}>
                <Icon name="moon" size={20} filled />
              </button>
            </div>
            <UserMenu user={user} onLogout={logout} logoutLabel={s('logout')} roleLabel={roleLabel} menuLabel={d('menu.open')} />
          </div>
        </header>

        {apiDown && <div className="dx-banner" role="alert">{t('common.errorApi')}</div>}

        <main className="dx-content">
          {view === 'dashboard' && (
            <>
              <DashboardView
                action={
                  canDecide && (
                    <button type="button" className="dx-create" onClick={() => setCreating(true)}>
                      <Icon name="plus" size={18} stroke={2.4} /> {d('create')}
                    </button>
                  )
                }
                name={firstName}
                runs={runs}
                approvals={approvals}
                pendingTotal={pendingTotal}
                analytics={analytics}
                apiDown={apiDown}
                checkedAt={checkedAt}
                query={query}
                onViewApprovals={() => go('approvals')}
                onViewWorkflows={() => go('workflows')}
                onViewAnalytics={() => go('analytics')}
                approvalProps={approvalProps}
              />
            </>
          )}
          {view === 'approvals' && (
            <>
              <ApprovalCenter items={approvals.filter((a) => matchesApproval(a, q, d))} total={pendingTotal} filtered={Boolean(q)} {...approvalProps} />
              <PolicyPanel notify={approvalProps.notify} />
            </>
          )}
          {view === 'workflows' && (
            <div className="dx-legacy">
              <Runs runs={runs.slice(0, 10)} activeId={selectedId} onSelect={onSelectRun} />
              <CustomerCard />
            </div>
          )}
          {view === 'agents' && <AgentsView analytics={analytics} />}
          {view === 'builder' && <Builder notify={notify} onGo={go} />}
          {view === 'history' && <History runId={historyRun} onSelect={setHistoryRun} />}
          {view === 'analytics' && <div className="dx-legacy"><Analytics /></div>}
          {view === 'knowledge' && <Knowledge notify={notify} />}
          {view === 'ops' && <Ops notify={notify} />}
          {view === 'notifications' && <Notifications notify={notify} />}
          {view === 'access' && isAdmin && <Access notify={notify} />}
          {view === 'audit' && isAdmin && <AuditLog notify={notify} onOpenRun={(id) => { setHistoryRun(id); go('history'); }} />}
        </main>
      </div>

      {creating && <NewWorkflowModal onClose={() => setCreating(false)} onCreated={handleCreated} notify={notify} />}
    </div>
  );
}
