'use client';

// The TV poster card. Artwork is the hero; focus turns it into a little
// marquee: a paper-white ring, a lime play token, and the title lifted clear
// of the artwork.

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Play, Star } from 'lucide-react';
import { cn, formatRating, formatYear, posterUrl } from '@/lib/utils';
import { tvFocus } from './TvShell';
import type { MediaSummary } from '@/lib/types';

export type TvCardShape = 'portrait' | 'landscape' | 'wide';

const SHAPE_CLASS: Record<TvCardShape, string> = {
  portrait: 'w-[158px] xl:w-[176px] aspect-[2/3]',
  landscape: 'w-[220px] xl:w-[292px] aspect-[16/9]',
  wide: 'w-[260px] xl:w-[360px] aspect-[16/9]',
};

export interface TvCardProps {
  readonly media: MediaSummary;
  readonly shape?: TvCardShape;
  /** 0–1 watch progress, drawn as a bold lime rule along the bottom. */
  readonly progress?: number;
  readonly subtitle?: string;
  readonly priority?: boolean;
}

export function TvCard({
  media,
  shape = 'portrait',
  progress,
  subtitle,
  priority,
}: TvCardProps) {
  const rating = formatRating(media.rating);
  const year = formatYear(media.year);
  const portrait = posterUrl(media.poster, 'w500');
  const backdrop = media.backdrop ?? media.poster;
  const src = shape === 'portrait' ? portrait : backdrop;
  const meta = [year, media.genres?.[0]].filter(Boolean).join('  /  ');
  const [artFailed, setArtFailed] = React.useState(false);

  React.useEffect(() => {
    setArtFailed(false);
  }, [src]);

  return (
    <Link
      href={`/tv/title/${media.kind}/${media.id}`}
      data-tv-focus
      data-focus-key={`card-${media.kind}-${media.id}`}
      className={tvFocus(
        cn(
          'group/card relative block shrink-0 overflow-hidden rounded-[18px] border border-white/[0.09] bg-night-850 shadow-[0_18px_50px_-28px_rgba(0,0,0,0.95)]',
          'focus:z-20 focus:scale-[1.04] focus:border-volt/65 focus:ring-offset-2',
          SHAPE_CLASS[shape],
        ),
      )}
    >
      {src && !artFailed ? (
        <Image
          src={src}
          alt={media.title}
          fill
          sizes="380px"
          priority={priority}
          onError={() => setArtFailed(true)}
          className="object-cover transition-transform duration-[900ms] ease-out-expo group-hover/card:scale-[1.06] group-focus/card:scale-[1.08]"
        />
      ) : (
        <div className="relative grid h-full w-full place-items-center overflow-hidden bg-[radial-gradient(circle_at_28%_18%,rgba(215,183,122,0.2),transparent_50%),linear-gradient(145deg,#241920,#120D10)] px-5 pb-10 text-center">
          <span className="tv-perf-x absolute inset-x-0 top-4 h-2.5 opacity-20" />
          <span className="tv-editorial text-[22px] leading-[1] text-ivory/75 xl:text-[27px]">{media.title}</span>
          <span className="tv-kicker absolute bottom-4 text-volt/55">{media.kind === 'tv' ? 'Series' : 'Film'}</span>
        </div>
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-night-950 via-night-950/25 to-transparent opacity-90 transition-opacity duration-500 group-hover/card:opacity-100 group-focus/card:opacity-100" />
      <div className="absolute inset-0 bg-gradient-to-br from-transparent via-transparent to-volt/[0.08] opacity-0 transition-opacity duration-500 group-focus/card:opacity-100" />

      {/* Type stamp and score */}
      <div className="absolute inset-x-0 top-0 flex items-start justify-between p-2.5 xl:p-3.5">
        <span className="rounded-full border border-white/15 bg-night-950/65 px-2 py-0.5 font-display text-[8px] font-semibold uppercase tracking-[0.12em] text-ivory/85 xl:px-2.5 xl:py-1 xl:text-[9px]">
          {media.kind === 'tv' ? 'Series' : 'Film'}
        </span>
        {rating ? (
          <span className="flex items-center gap-1 rounded-full border border-white/10 bg-night-950/65 px-2 py-0.5 font-mono text-[8.5px] font-semibold text-ivory/90 xl:px-2.5 xl:py-1 xl:text-[10px]">
            <Star className="h-2.5 w-2.5 text-volt" fill="currentColor" />
            {rating}
          </span>
        ) : null}
      </div>

      {/* Focus play token */}
      <span className="absolute right-2.5 top-9 grid h-8 w-8 translate-y-1 scale-90 place-items-center rounded-full bg-volt text-night-950 opacity-0 shadow-[0_12px_28px_-8px_rgba(215,183,122,0.75)] transition-all duration-300 ease-out-expo group-hover/card:translate-y-0 group-hover/card:scale-100 group-hover/card:opacity-100 group-focus/card:translate-y-0 group-focus/card:scale-100 group-focus/card:opacity-100 xl:right-3.5 xl:top-12 xl:h-10 xl:w-10">
        <Play className="h-3.5 w-3.5 translate-x-px xl:h-4 xl:w-4" fill="currentColor" />
      </span>

      <div className={cn('absolute inset-x-0 bottom-0 p-2.5 xl:p-4', shape !== 'portrait' && 'xl:p-5')}>
        <p
          className={cn(
            'line-clamp-2 font-display font-semibold leading-[1.16] tracking-[-0.02em] text-ivory',
            shape === 'portrait' ? 'text-[12.5px] xl:text-[15px]' : 'text-[14px] xl:text-[18px]',
          )}
        >
          {media.title}
        </p>
        {subtitle ? (
          <p className="mt-0.5 truncate text-[9.5px] text-ivory/55 xl:mt-1 xl:text-[11px]">{subtitle}</p>
        ) : meta ? (
          <p className="mt-1 truncate font-mono text-[7.5px] uppercase tracking-[0.1em] text-ivory/48 xl:mt-1.5 xl:text-[9px] xl:tracking-[0.14em]">{meta}</p>
        ) : null}
        <span className="mt-2 block h-[2px] w-5 origin-left rounded-full bg-volt transition-transform duration-300 ease-out-expo group-hover/card:scale-x-[2.6] group-focus/card:scale-x-[2.6] xl:mt-3 xl:w-7 xl:group-hover/card:scale-x-[2.8]" />
      </div>

      {progress !== undefined && progress > 0.02 ? (
        <span className="absolute inset-x-0 bottom-0 h-[4px] bg-night-950/80 xl:h-[5px]">
          <span
            className="block h-full rounded-r-full bg-gradient-to-r from-signal via-volt to-ivory shadow-[0_0_12px_rgba(215,183,122,0.55)]"
            style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
          />
        </span>
      ) : null}
    </Link>
  );
}

/** The loading shape — same footprint, a quieter shimmer. */
export function TvCardSkeleton({ shape = 'portrait' }: { shape?: TvCardShape }) {
  return (
    <div
      className={cn(
        'skeleton shrink-0 rounded-[18px] border border-white/[0.06] bg-night-850',
        SHAPE_CLASS[shape],
      )}
    />
  );
}
