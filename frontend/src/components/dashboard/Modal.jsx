import { useEffect } from 'react';
import { useDash } from './dashText.js';

export default function Modal({ title, onClose, children, footer, wide = false, className = '' }) {
  const { d } = useDash();
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="dx-modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dx-modal__box ${wide ? 'dx-modal__box--wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="dx-modal__head">
          <h3>{title}</h3>
          <button type="button" className="dx-x" aria-label={d('close')} onClick={onClose}>
            ×
          </button>
        </header>
        <div className="dx-modal__body">{children}</div>
        {footer && <footer className="dx-modal__foot">{footer}</footer>}
      </div>
    </div>
  );
}
