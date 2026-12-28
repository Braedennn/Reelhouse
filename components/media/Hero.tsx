'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Info, Play, Star } from 'lucide-react';
import { cn, formatRating, formatRuntime, formatYear } from '@/lib/utils';
import type { MediaSummary } from '@/lib/types';

const ROTATE_MS = 9_000;

/**
 * The hero.
 *
 * One title at a time, cross-fading on a timer. The backdrop is full-bleed and
 * the type sits on a left-anchored scrim — opaque gradients, no frosting — so
 * the artwork stays the loudest thing on the screen.
 */
export function Hero({ items }: { items: readonly MediaSummary[] }) {
  const [index, setIndex] = React.useState(0);

  const slides = React.useMemo(
    () => items.filter((item) => item.backdrop || item.poster).slice(0, 6),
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

  const media = slides[Math.min(index, slides.length - 1)]!;
  const image = media.backdrop ?? media.poster;

  return (
    <section className="relative h-[62vh] min-h-[420px] w-full overflow-hidden border-b border-edge">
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
              'object-cover object-top transition-opacity duration-1000 ease-out-expo',
              // The active slide breathes: a 24-second push-in that resets
              // when the slide returns, so no cross-fade ever shows a drift.
              slideIndex === index ? 'animate-ken-burns opacity-100' : 'opacity-0',
            )}
          />
        );
      })}

      <div className="absolute inset-0 bg-beam-left" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-beam-bottom" />

      <div className="absolute inset-0 flex items-end">
        <div className="w-full max-w-2xl px-5 pb-12">
          <div key={`${media.kind}-${media.id}-meta`} className="space-y-4">
            {/* Each line enters after the one above it: the block lands like
                a title card rather than blinking in all at once. */}
            <div className="animate-fade-up opacity-0 [animation-delay:60ms]" style={{ animationFillMode: 'forwards' }}>
              <div className="flex items-center gap-2.5">
                <span className="rounded border border-gold/50 bg-gold/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] text-gold shadow-[0_0_18px_-6px_rgba(245,181,68,0.5)]">
                  {media.kind === 'tv' ? 'Series' : 'Film'}
                </span>
                {formatYear(media.year) ? (
                  <span className="text-[12px] text-ink-300">{formatYear(media.year)}</span>
                ) : null}
                {formatRating(media.rating) ? (
                  <span className="flex items-center gap-1 text-[12px] text-ink-300">
                    <Star className="h-3 w-3 text-gold" fill="currentColor" />
                    {formatRating(media.rating)}
                  </span>
                ) : null}
                {formatRuntime(media.runtime) ? (
                  <span className="text-[12px] text-ink-400">{formatRuntime(media.runtime)}</span>
                ) : null}
              </div>
            </div>

            <h1 className="animate-fade-up text-shadow-hard text-4xl font-bold leading-[1.05] tracking-tight text-ink-50 opacity-0 [animation-delay:140ms] sm:text-5xl" style={{ animationFillMode: 'forwards' }}>
              {media.title}
            </h1>

            {media.overview ? (
              <p className="animate-fade-up selectable line-clamp-3 max-w-xl text-[14px] leading-relaxed text-ink-200 text-shadow-soft opacity-0 [animation-delay:220ms]" style={{ animationFillMode: 'forwards' }}>
                {media.overview}
              </p>
            ) : null}

            <div className="animate-fade-up flex items-center gap-2.5 pt-1 opacity-0 [animation-delay:300ms]" style={{ animationFillMode: 'forwards' }}>
              <Link
                href={`/watch/${media.kind}/${media.id}`}
                className="press group/play inline-flex h-11 items-center gap-2 overflow-hidden rounded-lg bg-gold px-6 text-sm font-semibold text-void shadow-glow transition-all duration-300 ease-out-expo hover:-translate-y-0.5 hover:bg-gold-600 hover:shadow-[0_0_0_1px_rgba(245,181,68,0.4),0_18px_44px_-10px_rgba(245,181,68,0.65)]"
              >
                <Play className="h-4 w-4 transition-transform duration-300 ease-out-expo group-hover/play:scale-125" fill="currentColor" />
                Play
                {/* One light pass when the pointer lands. */}
                <span className="sheen-blade group-hover/play:translate-x-[420%] group-hover/play:opacity-100" />
              </Link>
              <Link
                href={`/title/${media.kind}/${media.id}`}
                className="press inline-flex h-11 items-center gap-2 rounded-lg border border-edge-hi bg-void-850/80 px-5 text-sm font-medium text-ink-100 shadow-soft transition-all duration-300 ease-out-expo hover:-translate-y-0.5 hover:border-gold/40 hover:bg-void-800"
              >
                <Info className="h-4 w-4" />
                Details
              </Link>
            </div>
          </div>
        </div>
      </div>

      {slides.length > 1 ? (
        <div className="absolute bottom-5 right-5 flex items-center gap-1.5">
          {slides.map((slide, slideIndex) => (
            <button
              key={`dot-${slide.kind}-${slide.id}`}
              type="button"
              onClick={() => setIndex(slideIndex)}
              aria-label={`Show ${slide.title}`}
              className={cn(
                'press h-1 rounded-full transition-all duration-300 ease-out-expo',
                slideIndex === index
                  ? 'w-7 bg-gold shadow-[0_0_10px_rgba(245,181,68,0.7)]'
                  : 'w-3 bg-ink-500/60 hover:w-5 hover:bg-ink-300',
              )}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
