import { useEffect, useRef, useState } from 'react';
import { useLang } from '../i18n.jsx';

// Fades and slides its content up the first time it scrolls into view.
export function Reveal({ as: Tag = 'div', delay = 0, className = '', children, ...rest }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag
      ref={ref}
      className={`reveal ${seen ? 'is-visible' : ''} ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
      {...rest}
    >
      {children}
    </Tag>
  );
}

// Thin bar at the top of the page that fills as you scroll.
export function ScrollProgress() {
  const ref = useRef(null);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const p = max > 0 ? Math.min(window.scrollY / max, 1) : 0;
      if (ref.current) ref.current.style.transform = `scaleX(${p})`;
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className="scroll-progress" aria-hidden="true">
      <div ref={ref} />
    </div>
  );
}

const LIVE = new Set(['running', 'awaiting_approval', 'pending_approval']);

export function StatusPill({ status }) {
  const { t } = useLang();
  return (
    <span className={`pill pill--${status}`}>
      <span className={`pill__dot ${LIVE.has(status) ? 'is-live' : ''}`} aria-hidden="true" />
      {t(`status.${status}`)}
    </span>
  );
}

export function Toast({ message }) {
  return (
    <div className={`toast ${message ? 'is-open' : ''}`} role="status" aria-live="polite">
      {message}
    </div>
  );
}
