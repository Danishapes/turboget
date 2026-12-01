import React, { useEffect } from 'react';

interface DialogProps {
  title: string;
  width?: number;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Escape closes the dialog unless disabled. */
  closeOnEscape?: boolean;
  /** Enter triggers this (the default button). */
  onEnter?: () => void;
  zIndex?: number;
}

export const Dialog: React.FC<DialogProps> = ({
  title, width = 520, onClose, children, footer, closeOnEscape = true, onEnter, zIndex,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEscape) {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Enter' && onEnter && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        onEnter();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, closeOnEscape, onEnter]);

  return (
    <div className="modal-backdrop" style={zIndex ? { zIndex } : undefined}>
      <div className="dialog" style={{ width, maxWidth: '96vw' }} role="dialog" aria-label={title}>
        <div className="dialog-title">
          <span className="title-text">{title}</span>
          <button className="dialog-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-footer">{footer}</div>}
      </div>
    </div>
  );
};
