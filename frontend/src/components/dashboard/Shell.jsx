import { useState } from 'react';
import { useAuth } from '../../auth.jsx';
import { useAuthText } from '../../authText.js';
import { useLang } from '../../i18n.jsx';
import { useDash } from './dashText.js';
import { Icon } from './Icon.jsx';
import DashboardView from './DashboardView.jsx';
import ApprovalCenter from './ApprovalCenter.jsx';
import NewWorkflowModal from './NewWorkflowModal.jsx';
import Runs from '../Runs.jsx';
import Analytics from '../Analytics.jsx';
import Audit from '../Audit.jsx';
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
function Avatar({ user, size = 40 }) {
  const [broken, setBroken] = useState(false);
  const initials = (user?.name ?? '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const photo = user?.role === 'admin' && !broken;
  return (
    <span className="dx-avatar" style={{ width: size, height: size }}>
      {photo ? <img src="/jawad.jpg" alt="" onError={() => setBroken(true)} /> : initials}
    </span>
  );
}

export default function Shell({ overview, approvals, pendingTotal, runs, apiDown, reloadAll, notify, selectedId, onSelectRun }) {
  const { user, logout, canDecide, isAdmin } = useAuth();
  const { s } = useAuthText();
  const { lang, setLang, t } = useLang();
  const { d } = useDash();
  const [view, setView] = useState('dashboard');
  const [theme, setTheme] = useState(initialTheme);
  const [creating, setCreating] = useState(false);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* ignore */
    }
  }

  function handleCreated(id) {
    setCreating(false);
    if (id) onSelectRun(id);
    reloadAll();
    setView('workflows');
  }

  const nav = [
    { id: 'dashboard', icon: 'home', label: d('nav.dashboard') },
    { id: 'approvals', icon: 'shield', label: d('nav.approvals'), badge: pendingTotal },
    { id: 'workflows', icon: 'flow', label: d('nav.workflows') },
    { id: 'analytics', icon: 'chart', label: d('nav.analytics') },
    ...(isAdmin ? [{ id: 'audit', icon: 'file', label: d('nav.audit') }] : []),
  ];

  const approvalProps = { canDecide, onDecided: reloadAll, notify };
  const firstName = (user?.name ?? '').split(' ')[0];

  return (
    <div className="dx" data-theme={theme}>
      <aside className="dx-side">
        <div className="dx-brand">
          <svg width="34" height="34" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="24" height="24" rx="7" stroke="#8b8cf6" strokeWidth="2" />
            <path d="M8 14h4l2-5 3 10 2-5h1" stroke="#8b8cf6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div>
            <strong>{d('brand')}</strong>
            <span>{d('tagline')}</span>
          </div>
        </div>

        <nav className="dx-nav" aria-label="Main">
          {nav.map((n) => (
            <button key={n.id} type="button" className={view === n.id ? 'is-active' : ''} aria-current={view === n.id ? 'page' : undefined} onClick={() => setView(n.id)}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
              {n.badge > 0 && <em className="dx-badge">{n.badge}</em>}
            </button>
          ))}
        </nav>

        <div className="dx-profile">
          <Avatar user={user} size={44} />
          <div>
            <strong>{user?.name}</strong>
            <span>{s(`role.${user?.role}`)}</span>
          </div>
          <button type="button" className="dx-logout" onClick={logout} aria-label={s('logout')} title={s('logout')}>
            <Icon name="logout" size={18} />
          </button>
        </div>
      </aside>

      <div className="dx-main">
        <header className="dx-top">
          {canDecide && (
            <button type="button" className="dx-btn dx-btn--primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={18} /> {d('create')}
            </button>
          )}
          <div className="dx-top__right">
            <div className="dx-lang" role="group" aria-label="Language">
              <button type="button" lang="en" className={lang === 'en' ? 'is-active' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>{t('lang.en')}</button>
              <button type="button" lang="ar" className={lang === 'ar' ? 'is-active' : ''} aria-pressed={lang === 'ar'} onClick={() => setLang('ar')}>{t('lang.ar')}</button>
            </div>
            <button type="button" className="dx-icon" onClick={toggleTheme} aria-label={theme === 'dark' ? d('theme.toLight') : d('theme.toDark')}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
            <button type="button" className="dx-icon dx-bell" aria-label={`${d('bell.label')}: ${pendingTotal}`} onClick={() => setView('approvals')}>
              <Icon name="bell" />
              {pendingTotal > 0 && <em className="dx-badge">{pendingTotal}</em>}
            </button>
            <div className="dx-user">
              <Avatar user={user} size={36} />
              <span>{user?.name}</span>
            </div>
          </div>
        </header>

        {apiDown && <div className="dx-banner" role="alert">{t('common.errorApi')}</div>}

        <main className="dx-content">
          {view === 'dashboard' && (
            <DashboardView
              name={firstName}
              overview={overview}
              runs={runs}
              approvals={approvals}
              pendingTotal={pendingTotal}
              apiDown={apiDown}
              onViewAll={() => setView('approvals')}
              approvalProps={approvalProps}
            />
          )}
          {view === 'approvals' && <ApprovalCenter items={approvals} {...approvalProps} />}
          {view === 'workflows' && (
            <div className="dx-legacy">
              <Runs runs={runs.slice(0, 10)} activeId={selectedId} onSelect={onSelectRun} />
              <CustomerCard />
            </div>
          )}
          {view === 'analytics' && <div className="dx-legacy"><Analytics /></div>}
          {view === 'audit' && isAdmin && <div className="dx-legacy"><Audit /></div>}
        </main>
      </div>

      {creating && <NewWorkflowModal onClose={() => setCreating(false)} onCreated={handleCreated} notify={notify} />}
    </div>
  );
}
