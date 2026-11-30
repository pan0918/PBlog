"use client";
import { CircleCheck, CircleX } from 'lucide-react';
import type { AdminToast } from './useAdminToast';

/** The toast every admin page shows after an action (bottom right, like sonner). */
export default function ToastMessage({ toast }: { toast: AdminToast }) {
  if (!toast) return null;
  const Icon = toast.type === 'success' ? CircleCheck : CircleX;
  return (
    <div className={`admin-toast admin-toast-${toast.type}`} role="status" aria-live="polite">
      <Icon aria-hidden="true" />
      <span>{toast.message}</span>
    </div>
  );
}
