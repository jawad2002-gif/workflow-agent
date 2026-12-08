import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import { useLang } from '../i18n.jsx';
import { useAuthText } from '../authText.js';
import { useDemoText } from '../demoText.js';
import './demo.css';

const DEMO = [
  { role: 'admin', email: 'admin@example.com', password: 'Admin123!' },
  { role: 'manager', email: 'manager@example.com', password: 'Manager123!' },
  { role: 'reviewer', email: 'reviewer@example.com', password: 'Reviewer123!' },
  { role: 'viewer', email: 'viewer@example.com', password: 'Viewer123!' },
];

export default function Login() {
  const { login, loginAsGuest } = useAuth();
  const { t, lang, setLang } = useLang();
  const { s } = useAuthText();
  const d = useDemoText();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function guest() {
    setBusy(true);
    setError('');
    try {
      await loginAsGuest();
    } catch (err) {
      setError(err.message === 'NETWORK' ? s('login.error.network') : d('demo.guestError'));
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err.message === 'NETWORK' ? s('login.error.network') : s('login.error.invalid'));
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form className="login__card" onSubmit={submit}>
        <div className="login__top">
          <div className="login__brand">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="24" height="24" rx="7" stroke="#34D3A4" strokeWidth="2" />
              <path d="M8 14h4l2-5 3 10 2-5h1" stroke="#34D3A4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{t('brand')}</span>
          </div>
          <div className="lang-switch" role="group" aria-label="Language">
            <button type="button" lang="en" className={lang === 'en' ? 'is-active' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>
              {t('lang.en')}
            </button>
            <button type="button" lang="ar" className={lang === 'ar' ? 'is-active' : ''} aria-pressed={lang === 'ar'} onClick={() => setLang('ar')}>
              {t('lang.ar')}
            </button>
          </div>
        </div>

        <h1 className="login__title">{s('login.title')}</h1>
        <p className="login__sub">{s('login.subtitle')}</p>

        <label className="login__field">
          {s('login.email')}
          <input type="email" autoComplete="username" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="login__field">
          {s('login.password')}
          <input type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>

        {error && <p className="login__error" role="alert">{error}</p>}

        <button className="login__btn" type="submit" disabled={busy}>
          {busy ? s('login.busy') : s('login.submit')}
        </button>

        <button className="login__guest" type="button" disabled={busy} onClick={guest}>
          {busy ? d('demo.guestBusy') : d('demo.guest')}
        </button>

        <div className="login__demo">
          <span>{s('login.demo')}</span>
          <div className="login__demo-row">
            {DEMO.map((d) => (
              <button
                key={d.role}
                type="button"
                onClick={() => {
                  setEmail(d.email);
                  setPassword(d.password);
                }}
              >
                {s(`role.${d.role}`)}
              </button>
            ))}
          </div>
        </div>

      </form>
    </main>
  );
}
