'use client';

// The featured wall: one film owns the room at a time, lit like a lobby card.
// A full-bleed print, a warm editorial title, a champagne ticket for the
// primary action, and restrained slide controls along the lower edge.

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, Info, Play, Star } from 'lucide-react';
import { cn, formatRating, formatRuntime, formatYear } from '@/lib/utils';
import { tvFocus } from './TvShell';
import type { MediaSummary } from '@/lib/types';

const ROTATE_MS = 11_000;

export function TvHero({ items }: { items: readonly MediaSummary[] }) {
  const [index, setIndex] = React.useState(0);

  const slides = React.useMemo(
    () => items.filter((item) => item.backdrop || item.poster).slice(0, 5),
    [items],
  );

  React.useEffect(() => {
    if (slides.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((value) => (value + 1) % slides.length);
    }, ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  if (slides.length === 0) return null;

  const activeIndex = Math.min(index, slides.length - 1);
  const media = slides[activeIndex]!;
  const rating = formatRating(media.rating);
  const year = formatYear(media.year);
  const runtime = formatRuntime(media.runtime);
  const genres = (media.genres ?? []).slice(0, 2);

  return (
    <section
      data-tv-hero
      className="relative h-[78vh] min-h-[440px] max-h-[820px] w-full overflow-clip bg-night-950"
    >
      {slides.map((slide, slideIndex) => {
        const source = slide.backdrop ?? slide.poster;
        if (!source) return null;
        return (
          <Image
            key={`${slide.kind}-${slide.id}`}
            src={source}
            alt={slide.title}
            fill
            priority={slideIndex === 0}
            sizes="100vw"
            className={cn(
              'object-cover object-top transition-opacity duration-[1100ms] ease-out-expo',
              slideIndex === activeIndex ? 'tv-ambient opacity-100' : 'scale-105 opacity-0',
            )}
          />
        );
      })}

      {/* The print falls into warm velvet-black behind the type. */}
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(12,9,11,0.98)_0%,rgba(12,9,11,0.92)_24%,rgba(12,9,11,0.58)_55%,rgba(12,9,11,0.1)_86%)]" />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(12,9,11,0.44)_0%,transparent_23%,transparent_54%,rgba(12,9,11,0.97)_100%)]" />
      <div className="pointer-events-none absolute -left-24 bottom-0 h-[360px] w-[360px] rounded-full bg-signal/[0.13] blur-[100px]" />
      <div className="pointer-events-none absolute bottom-8 left-1/3 h-[280px] w-[380px] rounded-full bg-volt/[0.06] blur-[110px]" />

      <div className="absolute right-8 top-5 z-20 hidden items-center gap-2.5 md:flex xl:right-12 xl:top-8">
        <span className="tv-kicker text-ivory/50">Featured tonight</span>
        <span className="font-display text-[11px] font-semibold tabular-nums tracking-[0.12em] text-volt">
          {activeIndex + 1} <span className="text-ivory/30">/ {slides.length}</span>
        </span>
      </div>

      <div className="relative z-20 flex h-full flex-col justify-end px-8 pb-9 pt-20 xl:px-12 xl:pb-16 xl:pt-28">
        <div key={`${media.kind}-${media.id}`} className="max-w-[720px] xl:max-w-[840px]">
          <div
            className="animate-fade-up mb-3.5 flex flex-wrap items-center gap-2 opacity-0 [animation-delay:40ms] xl:mb-5 xl:gap-3"
            style={{ animationFillMode: 'forwards' }}
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-volt/35 bg-night-950/50 px-3 py-1 font-display text-[9px] font-semibold uppercase tracking-[0.13em] text-volt backdrop-blur-sm xl:px-3.5 xl:py-1.5 xl:text-[10px]">
              <span className="h-1 w-1 rounded-full bg-volt" />
              Featured presentation
            </span>
            <span className="font-display text-[9.5px] font-medium uppercase tracking-[0.14em] text-ivory/55 xl:text-[11px]">
              {media.kind === 'tv' ? 'Original series' : 'Feature film'}
            </span>
            {genres.map((genre) => (
              <span
                key={genre}
                className="rounded-full border border-white/10 px-2.5 py-1 font-display text-[9px] font-medium uppercase tracking-[0.11em] text-ivory/58 xl:px-3 xl:py-1.5 xl:text-[10px]"
              >
                {genre}
              </span>
            ))}
          </div>

          <h1
            className="tv-editorial tv-title-shadow animate-fade-up max-w-[680px] text-[44px] leading-[0.93] text-ivory opacity-0 [animation-delay:90ms] md:text-[50px] xl:max-w-[900px] xl:text-[74px] 2xl:text-[86px]"
            style={{ animationFillMode: 'forwards' }}
          >
            {media.title}
          </h1>

          <div
            className="animate-fade-up mt-3.5 flex flex-wrap items-center gap-2.5 opacity-0 [animation-delay:160ms] xl:mt-6 xl:gap-4"
            style={{ animationFillMode: 'forwards' }}
          >
            {rating ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-volt/30 bg-volt/[0.08] px-2.5 py-1 font-mono text-[10px] font-semibold text-volt xl:gap-2 xl:px-3 xl:py-1.5 xl:text-[12px]">
                <Star className="h-3 w-3 xl:h-3.5 xl:w-3.5" fill="currentColor" />
                {rating}
              </span>
            ) : null}
            {year ? <span className="font-mono text-[10px] tracking-[0.1em] text-ivory/65 xl:text-[12px] xl:tracking-[0.14em]">{year}</span> : null}
            {runtime ? (
              <>
                <span className="h-1 w-1 rounded-full bg-ivory/25" />
                <span className="font-mono text-[10px] tracking-[0.1em] text-ivory/65 xl:text-[12px] xl:tracking-[0.14em]">{runtime}</span>
              </>
            ) : null}
          </div>

          {media.overview ? (
            <p
              className="animate-fade-up mt-3 line-clamp-2 max-w-[560px] text-[13px] leading-[1.58] text-ivory/68 opacity-0 [animation-delay:220ms] xl:mt-5 xl:line-clamp-3 xl:max-w-[640px] xl:text-[16px] xl:leading-[1.65]"
              style={{ animationFillMode: 'forwards' }}
            >
              {media.overview}
            </p>
          ) : null}

          <div
            className="animate-fade-up mt-5 flex items-center gap-2.5 opacity-0 [animation-delay:290ms] xl:mt-8 xl:gap-3.5"
            style={{ animationFillMode: 'forwards' }}
          >
            <Link
              href={`/tv/watch/${media.kind}/${media.id}`}
              data-tv-focus
              data-focus-key="hero-play"
              className={tvFocus(
                'group/play relative inline-flex h-11 items-center gap-2.5 overflow-hidden rounded-full bg-volt px-5 font-display text-[13px] font-semibold text-night-950 hover:bg-volt-300 xl:h-14 xl:gap-3 xl:px-8 xl:text-[16px]',
              )}
            >
              <span className="grid h-6 w-6 place-items-center rounded-full bg-night-950 text-volt xl:h-8 xl:w-8">
                <Play className="h-3 w-3 translate-x-px xl:h-3.5 xl:w-3.5" fill="currentColor" />
              </span>
              Play feature
              <ArrowUpRight className="h-3.5 w-3.5 transition-transform duration-300 ease-out-expo group-hover/play:-translate-y-0.5 group-hover/play:translate-x-0.5 xl:h-4 xl:w-4" />
              <span className="sheen-blade group-hover/play:translate-x-[520%] group-hover/play:opacity-100" />
            </Link>
            <Link
              href={`/tv/title/${media.kind}/${media.id}`}
              data-tv-focus
              data-focus-key="hero-details"
              className={tvFocus(
                'inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-night-950/50 px-5 font-display text-[12.5px] font-medium text-ivory hover:border-white/25 hover:bg-night-850 xl:h-14 xl:gap-2.5 xl:px-7 xl:text-[15px]',
              )}
            >
              <Info className="h-4 w-4 text-ivory/70 xl:h-[18px] xl:w-[18px]" strokeWidth={1.8} />
              More details
            </Link>
          </div>
        </div>
      </div>

      {slides.length > 1 ? (
        <div className="absolute bottom-4 right-8 z-30 hidden items-center gap-1.5 md:flex xl:bottom-8 xl:right-12 xl:gap-2">
          {slides.map((slide, slideIndex) => {
            const current = slideIndex === activeIndex;
            return (
              <button
                key={`slide-${slide.kind}-${slide.id}`}
                type="button"
                data-tv-focus
                data-focus-key={`hero-dot-${slideIndex}`}
                onClick={() => setIndex(slideIndex)}
                aria-label={`Show ${slide.title}`}
                aria-current={current ? 'true' : undefined}
                className={tvFocus(
                  'group/slide flex h-7 items-center gap-1.5 rounded-full border px-2 font-mono text-[8.5px] tabular-nums tracking-[0.1em] xl:h-8 xl:gap-2 xl:px-2.5 xl:text-[10px]',
                  current
                    ? 'border-volt/50 bg-night-950/65 text-volt'
                    : 'border-white/10 bg-night-950/45 text-ivory/42 hover:border-white/22 hover:text-ivory/80',
                )}
              >
                <span>{String(slideIndex + 1).padStart(2, '0')}</span>
                <span
                  className={cn(
                    'block h-[2px] rounded-full transition-all duration-500 ease-out-expo',
                    current ? 'w-5 bg-volt xl:w-7' : 'w-1.5 bg-white/20 group-hover/slide:w-3 group-hover/slide:bg-white/40',
                  )}
                />
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
