// Modal — centred glass pane with backdrop (DESIGN.md §9.6).
// Portal-less — relies on the natural z-order of a top-level fixed
// overlay. Dismisses on backdrop click + Escape. Callers own the
// form markup and the Save/Cancel buttons; this just provides the
// chrome (backdrop + card + optional title bar + close button).
import { useEffect, useRef } from 'react';
import './Modal.css';

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = '460px',
  labelledBy,
  dismissOnBackdrop = true,
}) {
  const cardRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) {
      if (e.key === 'Escape') onClose?.();
    }
    document.addEventListener('keydown', onKey);
    // Trap focus to the card on open.
    const previous = document.activeElement;
    cardRef.current?.focus();
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = bodyOverflow;
      previous?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="sb-modal__backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (dismissOnBackdrop && e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={cardRef}
        className="sb-modal__card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy || (title ? 'sb-modal-title' : undefined)}
        tabIndex={-1}
        style={{ maxWidth: width }}
      >
        {title ? (
          <header className="sb-modal__head">
            <div className="sb-modal__titles">
              <h2 id="sb-modal-title" className="sb-modal__title">{title}</h2>
              {subtitle ? <p className="sb-modal__subtitle">{subtitle}</p> : null}
            </div>
            <button
              type="button"
              className="sb-modal__close"
              onClick={() => onClose?.()}
              aria-label="Close"
            >
              ✕
            </button>
          </header>
        ) : null}
        <div className="sb-modal__body">{children}</div>
        {footer ? <footer className="sb-modal__foot">{footer}</footer> : null}
      </div>
    </div>
  );
}

export default Modal;
