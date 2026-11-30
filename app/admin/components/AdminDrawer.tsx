"use client";
import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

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
      <div className="admin-sheet-overlay" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={title} className="admin-sheet" style={{ width: `min(${width}px, 100vw)` }}>
        <div className="admin-sheet-header">
          <h3>{title}</h3>
          <button type="button" onClick={onClose} aria-label="关闭" className="header-btn">
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="admin-sheet-body">{children}</div>
        {footer && <div className="admin-sheet-footer">{footer}</div>}
      </aside>
    </div>
  );
}
