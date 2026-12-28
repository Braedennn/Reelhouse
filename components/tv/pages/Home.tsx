'use client';

// The TV home: the featured wall, a compact house inventory strip, then the
// rolling shelves. Every shelf is still a plain TvRow so the D-pad works the
// same from the first card to the last.

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchCatalog, fetchTitle } from '@/lib/api';
import { TvRow } from '@/components/tv/TvRow';
import { TvHero } from '@/components/tv/TvHero';
import { TvRailMark } from '@/components/tv/TvShell';
import { useList, useProgressMap } from '@/lib/store';
import { progressKey } from '@/lib/utils';
import type { CatalogHome, MediaSummary } from '@/lib/types';

export function TvHomePage() {
  const catalog = useQuery({
    queryKey: ['catalog', 'home'],
    queryFn: fetchCatalog,
  });
  const progressMap = useProgressMap();
  const { list } = useList();

  const progressFor = React.useCallback(
    (id: string) => {
      const point = progressMap[progressKey(id, 'movie')] ?? progressMap[progressKey(id, 'tv')];
      return point && point.dur > 0 ? point.t / point.dur : undefined;
    },
    [progressMap],
  );

  const continueKeys = React.useMemo(() => {
    return Object.entries(progressMap)
      .filter(([, point]) => !point.completed)
      .sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0))
      .slice(0, 12)
      .map(([key]) => key);
  }, [progressMap]);

  const continueTitles = useQuery({
    queryKey: ['tv-continue', continueKeys.join(',')],
    queryFn: async () => {
      const results = await Promise.all(
        continueKeys.map(async (key) => {
          const [kind, id] = key.split(':');
          if ((kind !== 'movie' && kind !== 'tv') || !id) return null;
          const details = await fetchTitle(id, kind).catch(() => null);
          return details?.media ?? null;
        }),
      );
      return results.filter((media): media is MediaSummary => media !== null);
    },
    enabled: continueKeys.length > 0,
  });

  const listIds = React.useMemo(() => [...new Set(list)].slice(0, 24), [list]);
  const listTitles = useQuery({
    queryKey: ['tv-list', listIds.join(',')],
    queryFn: async () => {
      const results = await Promise.all(
        listIds.map(async (id) => {
          for (const kind of ['movie', 'tv'] as const) {
            const details = await fetchTitle(id, kind).catch(() => null);
            if (details) return details.media;
          }
          return null;
        }),
      );
      return results.filter((media): media is MediaSummary => media !== null);
    },
    enabled: listIds.length > 0,
  });

  const data = catalog.data as CatalogHome | undefined;
  const trending = data?.trending ?? [];
  const films = data?.popularMovies ?? [];
  const shows = data?.popularShows ?? [];

  if (catalog.isError) {
    return (
      <div className="tv-grid flex min-h-[78vh] items-center justify-center px-12 text-center">
        <div className="max-w-xl rounded-[28px] border border-white/10 bg-night-900/90 p-10">
          <TvRailMark />
          <p className="tv-kicker mt-6 text-signal">Signal interrupted</p>
          <h1 className="tv-editorial mt-3 text-[52px] leading-none text-ivory">The catalog is off air.</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-ivory/55">
            {catalog.error instanceof Error ? catalog.error.message : 'The catalog could not be reached.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-14">
      <TvHero items={trending} />

      <div className="mt-3 xl:mt-7">
        <TvRow
          title="Continue watching"
          eyebrow="Pick up the thread"
          description="Your progress, kept on this device"
          items={continueTitles.data ?? []}
          shape="landscape"
          progressFor={progressFor}
          loading={continueTitles.isLoading && continueKeys.length > 0}
        />
        <TvRow
          title="Trending this week"
          eyebrow="The conversation"
          description="What the room is watching"
          items={trending}
          progressFor={progressFor}
          loading={catalog.isLoading}
        />
        <TvRow
          title="Popular films"
          eyebrow="Big-screen picks"
          description="Feature-length, front and centre"
          items={films}
          progressFor={progressFor}
          loading={catalog.isLoading}
        />
        <TvRow
          title="Popular shows"
          eyebrow="One more episode"
          description="Series worth settling into"
          items={shows}
          progressFor={progressFor}
          loading={catalog.isLoading}
        />
        {listTitles.data && listTitles.data.length > 0 ? (
          <TvRow
            title="From your library"
            eyebrow="Saved for later"
            items={listTitles.data}
            shape="landscape"
            progressFor={progressFor}
          />
        ) : null}
      </div>

      <footer className="mt-6 flex items-center gap-3 px-8 xl:mt-8 xl:gap-4 xl:px-12">
        <TvRailMark compact />
        <div>
          <p className="font-display text-[12px] font-semibold tracking-[0.1em] text-ivory/65 xl:text-[14px] xl:tracking-[0.12em]">REELHOUSE</p>
          <p className="mt-0.5 font-display text-[8px] font-medium uppercase tracking-[0.14em] text-ivory/28 xl:text-[9px]">
            End of tonight&apos;s programme
          </p>
        </div>
        <span className="tv-hairline ml-2 h-px flex-1 xl:ml-4" />
        <span className="hidden font-display text-[9px] uppercase tracking-[0.13em] text-ivory/25 xl:block">
          A private cinema for the living room
        </span>
      </footer>
    </div>
  );
}
