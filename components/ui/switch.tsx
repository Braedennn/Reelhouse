'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * A switch that reads as a physical toggle.
 *
 * Solid track, real border, no blur — the same rule every other surface in
 * this app follows.
 */
export function Switch({
  checked,
  onCheckedChange,
  label,
  hint,
  disabled,
  focusKey,
  variant = 'default',
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  /** The D-pad identity, on surfaces that navigate spatially. */
  focusKey?: string;
  /** The television variant speaks the midnight/lime language. */
  variant?: 'default' | 'tv';
}) {
  const tv = variant === 'tv';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      data-tv-focus={focusKey ? '' : undefined}
      data-focus-key={focusKey}
      className={cn(
        'group flex items-center transition-all duration-300 ease-out-expo',
        tv
          ? 'min-h-[70px] gap-3 rounded-[18px] border px-3.5 py-3 text-left focus:scale-[1.02] focus:ring-2 focus:ring-ivory focus:ring-offset-4 focus:ring-offset-night-950 xl:min-h-[92px] xl:gap-4 xl:rounded-[20px] xl:px-4 xl:py-4'
          : 'gap-3 rounded-lg border px-3 py-2 focus:ring-4 focus:ring-gold',
        tv
          ? checked
            ? 'border-volt/45 bg-volt/[0.08] hover:bg-volt/[0.12]'
            : 'border-white/[0.09] bg-night-850/80 hover:border-white/20 hover:bg-night-800'
          : checked
            ? 'border-gold/45 bg-gold/10 hover:bg-gold/15'
            : 'border-edge bg-void-850 hover:border-edge-hi hover:bg-void-800',
        disabled && 'pointer-events-none opacity-50',
      )}
    >
      <span
        className={cn(
          'relative block shrink-0 rounded-full transition-colors duration-200',
          tv ? 'h-5 w-9 xl:h-6 xl:w-11' : 'h-4 w-7',
          tv
            ? checked ? 'bg-volt' : 'bg-white/15 group-hover:bg-white/20'
            : checked ? 'bg-gold' : 'bg-void-600',
        )}
      >
        <span
          className={cn(
            'absolute rounded-full transition-transform duration-300 ease-out-expo',
            tv
              ? 'left-1 top-1 h-3 w-3 bg-night-950 shadow-sm xl:h-4 xl:w-4'
              : 'left-0.5 top-0.5 h-3 w-3 bg-void-950',
            tv
              ? (checked ? 'translate-x-4 xl:translate-x-5' : 'translate-x-0')
              : (checked ? 'translate-x-3.5' : 'translate-x-0'),
          )}
        />
      </span>
      <span className="flex min-w-0 flex-col items-start leading-tight">
        <span
          className={cn(
            tv ? 'font-display text-[13px] font-semibold tracking-[-0.01em] xl:text-[15px]' : 'text-[12px] font-medium',
            tv ? (checked ? 'text-ivory' : 'text-ivory/78') : (checked ? 'text-gold' : 'text-ink-200'),
          )}
        >
          {label}
        </span>
        {hint ? (
          <span className={cn('mt-0.5 xl:mt-1', tv ? 'text-[10px] leading-snug text-ivory/42 xl:text-[11.5px]' : 'text-[10px] text-ink-500')}>
            {hint}
          </span>
        ) : null}
      </span>
    </button>
  );
}
