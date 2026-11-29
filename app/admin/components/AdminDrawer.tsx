"use client";
import { useEffect, type ReactNode } from 'react';

interface AdminDrawerProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}

/** A panel that slides over the right side of the page, leaving the editor visible. */
export default function AdminDrawer({ open, title, onClose, children, footer, width = 520 }: AdminDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000 }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(15, 23, 42, 0.28)' }} />
      <aside
        role="dialog"
        aria-label={title}
        style={{
          position: 'absolute', top: 0, right: 0, bottom: 0,
          width: `min(${width}px, 100vw)`,
          background: 'var(--admin-bg-box)',
          boxShadow: '-12px 0 40px rgba(15, 23, 42, 0.14)',
          display: 'flex', flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid var(--admin-border)' }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--admin-text-primary)' }}>{title}</h3>
          <button type="button" onClick={onClose} aria-label="关闭" className="admin-btn-text" style={{ fontSize: 18, lineHeight: 1, padding: '2px 6px' }}>×</button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>{children}</div>
        {footer && (
          <div style={{ padding: '12px 20px', borderTop: '1px solid var(--admin-border)', display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}
