'use client';

import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PosterCard, PosterCardSkeleton, type PosterCardProps } from '@/components/media/PosterCard';

interface MediaRowProps {
  readonly title: string;
  readonly items: readonly PosterCardProps['media'][];
  readonly progressFor?: (id: string) => number | undefined;
  readonly priority?: boolean;
  readonly size?: 'sm' | 'md' | 'lg';
}

/**
 * A horizontal shelf.
 *
 * Scrolls with snap so a card never lands half-visible, and the arrows only
 * appear once there is somewhere to scroll to.
 */
export function MediaRow({ title, items, progressFor, priority, size = 'md' }: MediaRowProps) {
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  const [atStart, setAtStart] = React.useState(true);
  const [atEnd, setAtEnd] = React.useState(false);

  const update = React.useCallback(() => {
    const element = scrollerRef.current;
    if (!element) return;
    setAtStart(element.scrollLeft <= 4);
    setAtEnd(element.scrollLeft + element.clientWidth >= element.scrollWidth - 4);
  }, []);

  React.useEffect(() => {
    update();
    const element = scrollerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [update, items.length]);

  const nudge = React.useCallback((direction: -1 | 1) => {
    const element = scrollerRef.current;
    if (!element) return;
    const amount = element.clientWidth * 0.8;
    element.scrollBy({ left: direction * amount, behavior: 'smooth' });
  }, []);

  if (items.length === 0) return null;

  return (
    <section className="lazy-paint group/row relative">
      <h2 className="eyebrow mb-3 flex items-center gap-2.5 px-5">
        {/* The accent rule that grows as the row comes into view. */}
        <span className="h-3 w-0.5 rounded-full bg-gold shadow-[0_0_10px_rgba(245,181,68,0.6)] transition-all duration-500 ease-out-expo group-hover/row:h-3.5" />
        {title}
      </h2>

      <div className="relative">
        <div
          ref={scrollerRef}
          onScroll={update}
          className="no-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto scroll-pl-5 px-5 pb-1"
        >
          {items.map((media, index) => (
            <div key={`${media.kind}-${media.id}`} className="snap-start">
              <PosterCard
                media={media}
                size={size}
                priority={priority && index < 6}
                progress={progressFor?.(media.id)}
              />
            </div>
          ))}
        </div>

        {!atStart ? (
          <button
            type="button"
            onClick={() => nudge(-1)}
            aria-label="Scroll back"
            className="press absolute -left-1 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-md border border-edge bg-void-900/95 text-ink-200 opacity-0 shadow-menu transition-all duration-300 ease-out-expo hover:scale-105 hover:border-edge-hi hover:text-ink-50 group-hover/row:opacity-100"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        ) : null}

        {!atEnd ? (
          <button
            type="button"
            onClick={() => nudge(1)}
            aria-label="Scroll forward"
            className="press absolute -right-1 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-md border border-edge bg-void-900/95 text-ink-200 opacity-0 shadow-menu transition-all duration-300 ease-out-expo hover:scale-105 hover:border-edge-hi hover:text-ink-50 group-hover/row:opacity-100"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function MediaRowSkeleton({ title }: { title?: string }) {
  return (
    <section>
      {title ? <h2 className="eyebrow mb-3 px-5">{title}</h2> : <div className="skeleton mb-3 h-2.5 w-24 rounded px-5" />}
      <div className="flex gap-3.5 overflow-hidden px-5">
        {Array.from({ length: 8 }).map((_, index) => (
          <PosterCardSkeleton key={index} />
        ))}
      </div>
    </section>
  );
}
