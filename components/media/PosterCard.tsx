'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Play, Star } from 'lucide-react';
import { cn, formatRating, posterUrl } from '@/lib/utils';
import type { MediaKind, MediaSummary } from '@/lib/types';

export interface PosterCardProps {
  readonly media: MediaSummary;
  /** 0–1, how far through the title the user is — drawn as a thin gold bar. */
  readonly progress?: number;
  readonly priority?: boolean;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly className?: string;
}

const SIZES = {
  sm: 'w-[132px]',
  md: 'w-[168px]',
  lg: 'w-[200px]',
} as const;

export function PosterCard({ media, progress, priority, size = 'md', className }: PosterCardProps) {
  const src = posterUrl(media.poster, size === 'lg' ? 'w500' : 'w342');
  const rating = formatRating(media.rating);
  const href = `/title/${media.kind}/${media.id}`;

  return (
    <Link
      href={href}
      className={cn(
        'group relative block shrink-0 transition-all duration-300 ease-out-expo hover:-translate-y-1.5',
        SIZES[size],
        className,
      )}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-edge bg-void-800 shadow-card transition-all duration-300 ease-out-expo group-hover:-translate-y-1 group-hover:border-edge-hi group-hover:shadow-lift">
        {src ? (
          <Image
            src={src}
            alt={media.title}
            fill
            sizes="(max-width: 640px) 45vw, 200px"
            priority={priority}
            className="object-cover transition-transform duration-700 ease-out-expo group-hover:scale-[1.06]"
          />
        ) : (
          <div className="grid h-full w-full place-items-center px-3 text-center">
            <span className="text-[11px] font-medium leading-tight text-ink-500">{media.title}</span>
          </div>
        )}

        {/* The hover scrim — a gradient, never frosting. */}
        <div className="absolute inset-0 bg-gradient-to-t from-void-950/95 via-void-950/10 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />

        {/* One light pass across the poster on hover. */}
        <span className="sheen-blade group-hover:translate-x-[420%] group-hover:opacity-100" />

        <div className="absolute inset-x-2 bottom-2 flex translate-y-2 items-center justify-between opacity-0 transition-all duration-300 ease-out-expo group-hover:translate-y-0 group-hover:opacity-100">
          <span className="press grid h-9 w-9 place-items-center rounded-md bg-gold text-void shadow-glow transition-transform duration-300 ease-out-expo group-hover:scale-110">
            <Play className="h-4 w-4 translate-x-px" fill="currentColor" />
          </span>
          {media.kind === 'tv' ? (
            <span className="rounded border border-edge-hi bg-void-950/90 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-ink-200">
              Series
            </span>
          ) : null}
        </div>

        {rating ? (
          <span className="absolute right-2 top-2 flex items-center gap-1 rounded-md border border-edge-hi bg-void-950/85 px-1.5 py-0.5 text-[10px] font-semibold text-gold shadow-soft">
            <Star className="h-2.5 w-2.5" fill="currentColor" />
            {rating}
          </span>
        ) : null}

        {progress !== undefined && progress > 0.02 ? (
          <span className="absolute inset-x-0 bottom-0 h-[3px] bg-void-950/80">
            <span
              className="block h-full bg-gold shadow-[0_0_8px_rgba(245,181,68,0.7)]"
              style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
            />
          </span>
        ) : null}
      </div>

      <div className="mt-2 space-y-0.5 px-0.5">
        <p className="truncate text-[13px] font-medium text-ink-100 transition-colors group-hover:text-white">
          {media.title}
        </p>
        <p className="truncate text-[11px] text-ink-500">
          {media.year ?? '—'}
          {media.kind === 'tv' ? ' · Series' : ''}
        </p>
      </div>
    </Link>
  );
}

/** The row's loading shape — same footprint, no content. */
export function PosterCardSkeleton({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  return (
    <div className={cn('shrink-0', SIZES[size])}>
      <div className="skeleton aspect-[2/3] w-full rounded-lg" />
      <div className="skeleton mt-2 h-3 w-4/5 rounded" />
      <div className="skeleton mt-1.5 h-2.5 w-2/5 rounded" />
    </div>
  );
}

export function posterHref(kind: MediaKind, id: number): string {
  return `/title/${kind}/${id}`;
}
