import { useEffect, useState } from 'react';
import { useLang } from '../i18n.jsx';
import { useAuth } from '../auth.jsx';
import { useAuthText } from '../authText.js';

export default function Header({ pending }) {
  const { t, lang, setLang } = useLang();
  const { user, logout, isAdmin } = useAuth();
  const { s } = useAuthText();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className={`header ${scrolled ? 'header--scrolled' : ''}`}>
      <div className="container header__inner">
        <a className="brand" href="#top">
          <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="24" height="24" rx="7" stroke="#34D3A4" strokeWidth="2" />
            <path d="M8 14h4l2-5 3 10 2-5h1" stroke="#34D3A4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{t('brand')}</span>
        </a>

        <nav className="nav" aria-label="Main">
          <a href="#overview">{t('nav.overview')}</a>
          <a href="#approvals">
            {t('nav.approvals')}
            {pending > 0 && <span className="badge">{pending}</span>}
          </a>
          <a href="#runs">{t('nav.runs')}</a>
          {isAdmin && <a href="#audit">{s('nav.audit')}</a>}
        </nav>

        <div className="header__right">
          <div className="lang-switch" role="group" aria-label="Language">
            <button type="button" lang="en" className={lang === 'en' ? 'is-active' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>
              {t('lang.en')}
            </button>
            <button type="button" lang="ar" className={lang === 'ar' ? 'is-active' : ''} aria-pressed={lang === 'ar'} onClick={() => setLang('ar')}>
              {t('lang.ar')}
            </button>
          </div>

          {user && (
            <div className="user-chip">
              <span className="user-chip__name">{user.name}</span>
              <span className={`user-chip__role user-chip__role--${user.role}`}>{s(`role.${user.role}`)}</span>
              <button type="button" onClick={logout}>{s('logout')}</button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}