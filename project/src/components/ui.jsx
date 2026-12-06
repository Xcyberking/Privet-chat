import { useEffect, useState } from 'react';
import { MessageCircle, X } from 'lucide-react';

const hashHue = (s = '') => {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
};

export const initialsOf = (name = '') =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => (p[0] ? p[0].toUpperCase() : ''))
    .join('') || '?';

/** Avatar with image, graceful initials fallback and optional presence dot. */
export function Avatar({ user, size = 44, online = false, onClick, className = '' }) {
  const [failed, setFailed] = useState(false);
  const src = user?.profilePic || '';
  const name = user?.name || user?.username || '?';

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImg = !!src && !failed;
  const Tag = onClick ? 'button' : 'span';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-label={onClick ? `Open ${name}'s profile` : undefined}
      className={`avatar ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: showImg ? undefined : `hsl(${hashHue(name)} 55% 45%)`,
      }}
    >
      {showImg ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(true)} />
      ) : (
        <span>{initialsOf(name)}</span>
      )}
      {online && <i className="presence-dot" />}
    </Tag>
  );
}

export function Spinner({ size = 22 }) {
  return <span className="spinner" style={{ width: size, height: size }} role="status" aria-label="Loading" />;
}

export function Splash({ label = 'Loading…', children }) {
  return (
    <div className="splash">
      <div className="brand-mark large">
        <MessageCircle size={34} />
      </div>
      <Spinner />
      <p>{label}</p>
      {children}
    </div>
  );
}

export function EmptyState({ icon, title, text }) {
  return (
    <div className="empty-state">
      {icon}
      <h3>{title}</h3>
      {text && <p>{text}</p>}
    </div>
  );
}

/** Modal sheet: centred card on desktop, bottom sheet on mobile. Closes on Esc / backdrop. */
export function Sheet({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <header className="sheet-header">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
          <h2>{title}</h2>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmModal({ dialog, onCancel }) {
  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, onCancel]);

  if (!dialog) return null;
  return (
    <div
      className="overlay overlay-top"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal" role="alertdialog" aria-modal="true" aria-label={dialog.title}>
        <h3>{dialog.title}</h3>
        <p>{dialog.message}</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${dialog.danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={dialog.onConfirm}
          >
            {dialog.confirmLabel || 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toast({ toast }) {
  if (!toast) return null;
  return (
    <div className={`toast toast-${toast.type}`} role="status" aria-live="polite">
      {toast.msg}
    </div>
  );
}
