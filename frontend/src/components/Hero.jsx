import { useState } from 'react';
import { api } from '../api.js';
import { useLang } from '../i18n.jsx';
import { useAuth } from '../auth.jsx';
import { useApprovalText } from '../approvalText.js';

export default function Hero({ onRunCreated, notify }) {
  const { t } = useLang();
  const { s } = useApprovalText();
  const { canDecide: canRun } = useAuth(); // admins and reviewers may start the agent
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = prompt.trim().length >= 5;

  // The first two examples come from translations.js; the others from the extra strings file.
  const examples = [
    { key: 'ex1', label: t('cmd.ex1.label'), prompt: t('cmd.ex1.prompt') },
    { key: 'ex2', label: t('cmd.ex2.label'), prompt: t('cmd.ex2.prompt') },
    { key: 'ex3', label: s('hero.ex3.label'), prompt: s('hero.ex3.prompt') },
    { key: 'ex4', label: s('hero.ex4.label'), prompt: s('hero.ex4.prompt') },
  ];

  async function submit(e) {
    e.preventDefault();
    if (!valid || busy || !canRun) return;
    setBusy(true);
    try {
      const res = await api.createRun(prompt.trim());
      setPrompt('');
      onRunCreated(res.data.id);
    } catch (err) {
      notify(err.message);
    } finally {
      setBusy(false);
    }
  }

  function useExample(text) {
    setPrompt(text);
    document.getElementById('cmd')?.focus();
  }

  return (
    <section className="hero container" id="top">
      <div className="hero__glow" aria-hidden="true" />

      <div className="badge-pill rise" style={{ '--i': 0 }}>
        <span className="dot dot--accent is-live" aria-hidden="true" />
        {t('hero.badge')}
      </div>

      <h1 className="hero__title rise" style={{ '--i': 1 }}>
        {t('hero.title1')}
        <br />
        <span className="accent">{t('hero.title2')}</span>
      </h1>

      <p className="hero__sub rise" style={{ '--i': 2 }}>
        {t('hero.subtitle')}
      </p>

      <form className="command rise" style={{ '--i': 3 }} onSubmit={submit}>
        <label htmlFor="cmd">{t('cmd.label')}</label>
        <textarea
          id="cmd"
          dir="auto"
          rows={3}
          maxLength={2000}
          value={prompt}
          disabled={!canRun}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit(e);
          }}
          placeholder={t('cmd.placeholder')}
        />
        <div className="command__examples">
          <span className="muted small">{t('cmd.examples')}</span>
          {examples.map((ex) => (
            <button key={ex.key} type="button" className="chip-btn" disabled={!canRun} onClick={() => useExample(ex.prompt)}>
              {ex.label}
            </button>
          ))}
        </div>
        <div className="command__footer">
          <span className="muted small">{t('cmd.hint')}</span>
          <button className="btn btn--primary" type="submit" disabled={!valid || busy || !canRun}>
            {busy ? t('cmd.running') : t('cmd.run')}
          </button>
        </div>
        {!canRun && (
          <p className="hero__note" role="status">
            {s('hero.viewerNote')}
          </p>
        )}
      </form>
    </section>
  );
}
