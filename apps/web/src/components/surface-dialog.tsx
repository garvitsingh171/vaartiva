'use client';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icon';

// Keep children mounted when a panel needs to retain drafts or consent subscriptions.
export function SurfaceDialog({
  label,
  open = true,
  busy = false,
  onDismiss,
  children,
  variant = 'dialog',
}: {
  label: string;
  open?: boolean;
  busy?: boolean;
  onDismiss: () => void;
  children: ReactNode;
  variant?: 'dialog' | 'drawer' | 'wide';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const opener = document.activeElement;
    dialog.showModal();
    dialog.scrollTop = 0;
    return () => {
      dialog.close();
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        !document.querySelector('dialog[open]')
      )
        opener.focus({ preventScroll: true });
    };
  }, [open]);
  return (
    <dialog
      className={'sheet ' + variant}
      aria-label={label}
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
      onCancel={(event) => {
        // React bubbles the dialog cancel event through nested modal forms.
        event.stopPropagation();
        event.preventDefault();
        if (!busy) onDismiss();
      }}
    >
      <button
        className="text-button sheet-close"
        type="button"
        title="Dismiss"
        aria-label="Dismiss"
        disabled={busy}
        onClick={onDismiss}
      >
        <Icon name="close" />
      </button>
      {children}
    </dialog>
  );
}

export function ActionDialog({
  title,
  children,
  busy,
  primary = false,
  unmountOnClose = false,
}: {
  primary?: boolean;
  unmountOnClose?: boolean;
  title: string;
  children: ReactNode;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={primary ? 'primary-button mt-4' : 'secondary-button mt-4'}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {title}
      </button>
      <SurfaceDialog label={title} open={open} busy={busy} onDismiss={() => setOpen(false)}>
        <h2>{title}</h2>
        {(open || !unmountOnClose) && children}
      </SurfaceDialog>
    </>
  );
}
