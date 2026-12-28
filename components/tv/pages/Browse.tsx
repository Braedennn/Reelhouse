'use client';

// The TV browse room: one large editorial masthead, a fast genre ribbon,
// and a poster wall that fills the width of the television.

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { fetchCatalog } from '@/lib/api';
import { TvCard } from '@/components/tv/TvCard';
import { tvFocus } from '@/components/tv/TvShell';
import { useTvRoute } from '@/lib/tv-route';
import { cn } from '@/lib/utils';
import type { CatalogHome, MediaKind, MediaSummary } from '@/lib/types';

const GENRES = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Drama',
  'Fantasy',
  'Horror',
  'Romance',
  'Sci-Fi',
  'Thriller',
] as const;

export function TvBrowsePage() {
  const route = useTvRoute();
  const router = useRouter();
  const searchParams = useSearchParams();
  const kind: MediaKind = route.kind === 'tv' ? 'tv' : 'movie';
  const genre = searchParams?.get('genre');

  const catalog = useQuery({
    queryKey: ['catalog', 'home'],
    queryFn: fetchCatalog,
  });

  const shelf = React.useMemo<readonly MediaSummary[]>(() => {
    const data = catalog.data as CatalogHome | undefined;
    if (!data) return [];
    const base = kind === 'movie' ? data.popularMovies : data.popularShows;
    if (!genre) return base;
    return base.filter((media) => media.genres?.includes(genre));
  }, [catalog.data, kind, genre]);

  const label = kind === 'movie' ? 'Films' : 'Shows';
  const blurb = kind === 'movie'
    ? 'Feature-length stories, restored to the big wall. Pick a genre or let the whole shelf unspool.'
    : 'Long-form worlds worth settling into. Find a series for tonight, or choose the genre that fits the mood.';

  return (
    <div className="relative min-h-full overflow-clip px-8 pb-10 pt-7 xl:px-12 xl:pb-16 xl:pt-10">
      <div className="tv-grid pointer-events-none absolute inset-0 opacity-70" />
      <div className="pointer-events-none absolute -right-28 top-0 h-[380px] w-[380px] rounded-full bg-signal/[0.12] blur-[100px]" />

      <header className="relative flex items-end justify-between gap-5">
        <div className="max-w-[560px]">
          <p className="tv-kicker flex items-center gap-2 text-volt">
            <span className="h-1 w-1 rounded-full bg-volt" />
            The complete shelf
          </p>
          <h1 className="tv-editorial mt-2 text-[48px] leading-[0.88] text-ivory xl:mt-3 xl:text-[78px]">
            {label}<span className="italic text-volt">.</span>
          </h1>
          <p className="mt-2.5 max-w-[510px] text-[12px] leading-[1.55] text-ivory/48 xl:mt-5 xl:max-w-xl xl:text-[15px] xl:leading-[1.65]">{blurb}</p>
        </div>

        <div className="flex shrink-0 items-end gap-3 pb-1 xl:gap-5">
          <div className="text-right">
            <p className="tv-editorial text-[46px] leading-[0.8] tabular-nums text-ivory/85 xl:text-[76px]">
              {catalog.isLoading ? '—' : shelf.length}
            </p>
            <p className="mt-1.5 font-display text-[8px] font-medium uppercase tracking-[0.1em] text-ivory/36 xl:mt-3 xl:text-[10px] xl:tracking-[0.14em]">
              {genre ? `${genre} ${kind === 'movie' ? 'films' : 'series'}` : kind === 'movie' ? 'films on the shelf' : 'series on the shelf'}
            </p>
          </div>
          <span className="mb-1 hidden h-10 w-px bg-white/10 xl:mb-2 xl:block xl:h-16" />
          <span className="mb-1.5 hidden max-w-[140px] font-display text-[9px] uppercase leading-relaxed tracking-[0.12em] text-ivory/28 xl:block">
            Curated catalog · updated live
          </span>
        </div>
      </header>

      <div className="relative mt-5 flex items-center gap-3 xl:mt-8">
        <div className="no-scrollbar flex flex-1 gap-1.5 overflow-x-auto pb-1 xl:gap-2">
          <button
            type="button"
            data-tv-focus
            data-focus-key="genre-all"
            onClick={() => router.push(`/tv/browse/${kind}`)}
            className={cn(
              tvFocus('shrink-0 rounded-full border px-3 py-1.5 font-display text-[8.5px] font-semibold uppercase tracking-[0.1em] xl:px-4 xl:py-2.5 xl:text-[10px] xl:tracking-[0.13em]'),
              !genre
                ? 'border-volt/60 bg-[#2C1F26] text-volt'
                : 'border-white/[0.08] bg-white/[0.025] text-ivory/42 hover:border-white/18 hover:text-ivory',
            )}
          >
            All {kind === 'movie' ? 'films' : 'shows'}
          </button>
          {GENRES.map((option) => (
            <button
              key={option}
              type="button"
              data-tv-focus
              data-focus-key={`genre-${option}`}
              onClick={() => router.push(`/tv/browse/${kind}?genre=${encodeURIComponent(option)}`)}
              className={cn(
                tvFocus('shrink-0 rounded-full border px-3 py-1.5 font-display text-[8.5px] font-semibold uppercase tracking-[0.1em] xl:px-4 xl:py-2.5 xl:text-[10px] xl:tracking-[0.13em]'),
                genre === option
                  ? 'border-volt/60 bg-[#2C1F26] text-volt'
                  : 'border-white/[0.08] bg-white/[0.025] text-ivory/42 hover:border-white/18 hover:text-ivory',
              )}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <section className="relative mt-5 xl:mt-9">
        {shelf.length === 0 ? (
          <div className="grid min-h-[28vh] place-items-center rounded-[22px] border border-white/[0.07] bg-night-900/30 px-6 py-7 text-center xl:min-h-[42vh] xl:rounded-[28px] xl:px-8 xl:py-12">
            {catalog.isLoading ? (
              <div>
                <span className="mx-auto mb-4 block h-1 w-20 overflow-hidden rounded-full bg-white/10 xl:mb-5 xl:w-24">
                  <span className="tv-loader-bar block h-full w-1/3 rounded-full bg-volt" />
                </span>
                <p className="tv-kicker text-volt">Unspooling the shelf</p>
              </div>
            ) : (
              <div className="max-w-lg">
                <p className="tv-kicker text-signal">Empty reel</p>
                <p className="tv-editorial mt-2 text-[30px] leading-none text-ivory xl:mt-3 xl:text-[42px]">
                  Nothing in this genre yet.
                </p>
                <p className="mt-2 text-[12px] text-ivory/45 xl:mt-3 xl:text-[14px]">Choose another genre above, or return to the whole shelf.</p>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="mb-4 flex items-end gap-3 xl:mb-6 xl:gap-4">
              <div>
                <p className="tv-kicker mb-1 text-volt xl:mb-1.5">{genre ? `Selected genre / ${genre}` : 'The whole programme'}</p>
                <h2 className="font-display text-[21px] font-semibold leading-none tracking-[-0.03em] text-ivory xl:text-[27px]">
                  {genre ? genre : `All ${kind === 'movie' ? 'films' : 'shows'}`}
                </h2>
              </div>
              <span className="tv-hairline mb-1.5 h-px flex-1" />
              <span className="mb-0.5 font-display text-[8px] font-medium uppercase tracking-[0.1em] text-ivory/32 xl:text-[10px] xl:tracking-[0.14em]">
                {shelf.length} titles
              </span>
            </div>

            <div className="grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-x-4 gap-y-6 [&>a]:w-full xl:grid-cols-[repeat(auto-fill,minmax(196px,1fr))] xl:gap-x-5 xl:gap-y-8">
              {shelf.map((media, index) => (
                <TvCard key={`${media.kind}-${media.id}`} media={media} priority={index < 10} />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
