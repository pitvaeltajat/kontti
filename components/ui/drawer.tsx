'use client';

import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export type DrawerProps = {
  open: boolean;
  onClose: () => void;
  /** id of the dialog, referenced by the trigger's aria-controls. */
  id: string;
  /** Accessible name of the dialog. */
  label: string;
  /** Header content shown next to the close button. */
  title: ReactNode;
  children: ReactNode;
  /** Pinned below a border-t; the body above it scrolls. */
  footer?: ReactNode;
  /** Element that opened the drawer; focus returns to it on close. */
  triggerRef?: RefObject<HTMLElement | null>;
};

/**
 * A left side drawer for the mobile menus. Portalled to document.body so the
 * sticky header and `overflow-x: clip` cannot clip it. The page background is
 * made `inert` + `aria-hidden` while open, which is the focus trap: no library.
 */
export function Drawer({
  open,
  onClose,
  id,
  label,
  title,
  children,
  footer,
  triggerRef,
}: DrawerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    const trigger = triggerRef?.current ?? null;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    closeRef.current?.focus();

    // `inert` is the focus trap. It is unsupported on Safari < 15.5 and
    // Firefox < 112, where the trap degrades to a visual one.
    const siblings = Array.from(document.body.children).filter(
      (el) => el !== root && !el.hasAttribute('data-toast-viewport'),
    );
    for (const el of siblings) {
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    // The drawer is `md:hidden`; if the viewport grows past `md` while open,
    // close it so the page does not stay inert and scroll-locked.
    const desktop = window.matchMedia('(min-width: 768px)');
    const onDesktopChange = (event: MediaQueryListEvent) => {
      if (event.matches) onCloseRef.current();
    };
    desktop.addEventListener('change', onDesktopChange);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      desktop.removeEventListener('change', onDesktopChange);
      document.body.style.overflow = bodyOverflow;
      for (const el of siblings) {
        el.removeAttribute('inert');
        el.removeAttribute('aria-hidden');
      }
      const target = trigger ?? previouslyFocused;
      target?.focus();
    };
  }, [open, triggerRef]);

  if (!open) return null;

  return createPortal(
    <div ref={rootRef}>
      <div
        className="fixed inset-0 z-50 bg-black/40 md:hidden"
        aria-hidden="true"
        onClick={() => onCloseRef.current()}
      />
      <aside
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="fixed inset-y-0 left-0 z-50 flex w-[85%] max-w-xs flex-col border-r bg-card text-card-foreground shadow-lg animate-in slide-in-from-left motion-reduce:animate-none md:hidden"
      >
        <div className="flex items-center justify-between gap-2 border-b p-3 pl-4">
          <span className="font-bold">{title}</span>
          <button
            ref={closeRef}
            type="button"
            aria-label="Sulje valikko"
            onClick={() => onCloseRef.current()}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">{children}</div>
        {footer ? <div className="flex flex-col gap-0.5 border-t p-2">{footer}</div> : null}
      </aside>
    </div>,
    document.body,
  );
}
