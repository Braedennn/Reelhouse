import * as React from 'react';
import { cn } from '@/lib/utils';

type BadgeTone = 'neutral' | 'gold' | 'jade' | 'flare' | 'azure' | 'outline';

const tones: Record<BadgeTone, string> = {
  neutral: 'border-edge bg-void-800 text-ink-300',
  gold: 'border-gold/40 bg-gold/12 text-gold',
  jade: 'border-jade/40 bg-jade/12 text-jade',
  flare: 'border-flare/40 bg-flare/12 text-flare',
  azure: 'border-azure/40 bg-azure/12 text-azure',
  outline: 'border-edge-hi bg-transparent text-ink-400',
};

export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em]',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A small solid dot with a pulsing ring — used for "alive" server rows. */
export function LiveDot({ tone = 'jade', className }: { tone?: 'jade' | 'flare' | 'gold'; className?: string }) {
  const color = tone === 'flare' ? 'bg-flare' : tone === 'gold' ? 'bg-gold' : 'bg-jade';
  return (
    <span className={cn('relative grid h-2 w-2 place-items-center', className)}>
      <span className={cn('absolute inset-0 animate-pulse-ring rounded-full', color)} />
      <span className={cn('h-1.5 w-1.5 rounded-full', color)} />
    </span>
  );
}
