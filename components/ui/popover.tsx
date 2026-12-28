'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * A panel that opens and closes on the same element.
 *
 * Deliberately not a Radix Popover: the menus in this app are small, always
 * open downward-anchored to the right, and must stay inside the player's
 * stacking context. A hand-rolled panel is fewer moving parts.
 */
export function Popover({
  open,
  onClose,
  trigger,
  children,
  align = 'right',
  className,
}: {
  open: boolean;
  onClose: () => void;
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: 'left' | 'right';
  className?: string;
}) {
  const ref = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  return (
    <div ref={ref} className="relative">
      {trigger}
      {open ? (
        <div
          className={cn(
            'menu-panel absolute top-[calc(100%+6px)] z-40 animate-scale-in',
            align === 'right' ? 'right-0' : 'left-0',
            className,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

export function PopoverItem({
  active,
  label,
  hint,
  onClick,
}: {
  active?: boolean;
  label: React.ReactNode;
  hint?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-xs transition-colors',
        active ? 'bg-void-700 text-gold' : 'text-ink-300 hover:bg-void-800 hover:text-ink-50',
      )}
    >
      <span className="truncate">{label}</span>
      {hint ? <span className="shrink-0 font-mono text-[10px] text-ink-500">{hint}</span> : null}
    </button>
  );
}

export function PopoverDivider() {
  return <div className="my-1 h-px bg-edge" />;
}

export function PopoverLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-2.5 pb-1 pt-2 eyebrow">{children}</div>;
}
