'use client';

// A television shelf: a quiet editorial header, then a horizontally rolling
// strip of cards. The D-pad engine handles scrolling the focused card into view.

import * as React from 'react';
import { cn } from '@/lib/utils';
import { TvCard, TvCardSkeleton, type TvCardProps, type TvCardShape } from './TvCard';

export interface TvRowProps {
  readonly title: string;
  readonly items: readonly TvCardProps['media'][];
  readonly shape?: TvCardShape;
  readonly progressFor?: (id: string) => number | undefined;
  readonly subtitleFor?: (media: TvCardProps['media']) => string | undefined;
  readonly loading?: boolean;
  /** A short editorial line above the shelf title. */
  readonly eyebrow?: string;
  /** A quiet note at the far right of the header. */
  readonly description?: string;
}

export function TvRow({
  title,
  items,
  shape = 'portrait',
  progressFor,
  subtitleFor,
  loading,
  eyebrow = 'Now screening',
  description,
}: TvRowProps) {
  if (!loading && items.length === 0) return null;

  return (
    <section className="py-4 xl:py-6" aria-label={title}>
      <div className="mb-1 flex items-end gap-3 px-8 xl:mb-2 xl:gap-4 xl:px-12">
        <div className="min-w-0">
          <p className="tv-kicker mb-1 flex items-center gap-2 text-ivory/38 xl:mb-1.5">
            <span className="h-1 w-1 rounded-full bg-volt" />
            {eyebrow}
          </p>
          <h2 className="font-display text-[20px] font-semibold leading-none tracking-[-0.03em] text-ivory xl:text-[26px]">
            {title}
          </h2>
        </div>
        <span className="tv-hairline mb-1.5 hidden h-px flex-1 sm:block" />
        {description ? (
          <span className="mb-0.5 hidden shrink-0 font-display text-[9.5px] font-medium uppercase tracking-[0.12em] text-ivory/32 min-[1200px]:block">
            {description}
          </span>
        ) : null}
      </div>

      <div
        className={cn(
          'no-scrollbar flex gap-4 overflow-x-auto scroll-pl-8 px-8 py-4 xl:gap-5 xl:scroll-pl-12 xl:px-12 xl:py-5',
          '-my-2 xl:-my-4',
        )}
      >
        {loading
          ? Array.from({ length: 8 }).map((_, cardIndex) => (
              <TvCardSkeleton key={cardIndex} shape={shape} />
            ))
          : items.map((media, cardIndex) => (
              <TvCard
                key={`${media.kind}-${media.id}`}
                media={media}
                shape={shape}
                priority={cardIndex < 6}
                progress={progressFor?.(media.id)}
                subtitle={subtitleFor?.(media)}
              />
            ))}
      </div>
    </section>
  );
}
