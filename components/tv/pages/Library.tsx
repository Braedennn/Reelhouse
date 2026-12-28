'use client';

// The TV library: a private back room for unfinished films and saved titles.
// Two large tabs switch between Continue and Saved; the cards keep the same
// D-pad language as the rest of the house.

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, Play, Trash2 } from 'lucide-react';
import { fetchTitle } from '@/lib/api';
import { TvCard, TvCardSkeleton } from '@/components/tv/TvCard';
import { tvFocus } from '@/components/tv/TvShell';
import { useList, useProgressMap } from '@/lib/store';
import { cn, progressKey } from '@/lib/utils';
import type { MediaSummary } from '@/lib/types';

export function TvLibraryPage() {
  const progressMap = useProgressMap();
  const { list, toggle } = useList();
  const [tab, setTab] = React.useState<'continue' | 'list'>('continue');

  const continueKeys = React.useMemo(
    () =>
      Object.entries(progressMap)
        .filter(([, point]) => !point.completed)
        .sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0))
        .slice(0, 20)
        .map(([key]) => key),
    [progressMap],
  );

  const continueTitles = useQuery({
    queryKey: ['tv-library-continue', continueKeys.join(',')],
    queryFn: async () => {
      const results = await Promise.all(
        continueKeys.map(async (key) => {
          const [kind, rawId] = key.split(':');
          if ((kind !== 'movie' && kind !== 'tv') || !rawId) return null;
          const details = await fetchTitle(rawId, kind).catch(() => null);
          return details?.media ?? null;
        }),
      );
      return results.filter((media): media is MediaSummary => media !== null);
    },
    enabled: continueKeys.length > 0,
  });

  const listIds = React.useMemo(() => [...new Set(list)].slice(0, 40), [list]);
  const listTitles = useQuery({
    queryKey: ['tv-library-list', listIds.join(',')],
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

  const progressFor = React.useCallback(
    (id: string) => {
      const point = progressMap[progressKey(id, 'movie')] ?? progressMap[progressKey(id, 'tv')];
      return point && point.dur > 0 ? point.t / point.dur : undefined;
    },
    [progressMap],
  );

  const items = tab === 'continue' ? continueTitles.data ?? [] : listTitles.data ?? [];
  const loading = tab === 'continue'
    ? continueTitles.isLoading && continueKeys.length > 0
    : listTitles.isLoading && listIds.length > 0;

  return (
    <div className="relative min-h-full overflow-clip px-8 pb-10 pt-7 xl:px-12 xl:pb-16 xl:pt-10">
      <div className="tv-grid pointer-events-none absolute inset-0 opacity-70" />
      <div className="pointer-events-none absolute -right-24 top-8 h-[360px] w-[360px] rounded-full bg-signal/[0.11] blur-[100px]" />

      <header className="relative max-w-4xl">
        <p className="tv-kicker flex items-center gap-2 text-volt">
          <span className="h-1 w-1 rounded-full bg-volt" />
          Private library
        </p>
        <h1 className="tv-editorial mt-2 text-[42px] leading-[0.9] text-ivory xl:mt-3 xl:text-[68px]">
          Your cinema, <span className="italic text-volt/90">kept close.</span>
        </h1>
        <p className="mt-2.5 max-w-[500px] text-[12px] leading-[1.55] text-ivory/48 xl:mt-5 xl:max-w-xl xl:text-[15px] xl:leading-[1.65]">
          Unfinished stories and saved discoveries live here, on this device, ready whenever the room is.
        </p>
      </header>

      <div className="relative mt-5 flex flex-wrap items-center justify-between gap-3 xl:mt-9 xl:gap-5">
        <div className="flex items-center gap-1 rounded-[17px] border border-white/[0.08] bg-night-900/70 p-1 xl:gap-2 xl:rounded-[22px] xl:p-1.5">
          {([
            { id: 'continue' as const, label: 'Continue watching', count: continueKeys.length, icon: Play },
            { id: 'list' as const, label: 'Saved titles', count: list.length, icon: Bookmark },
          ]).map((option) => {
            const active = tab === option.id;
            const Icon = option.icon;
            return (
              <button
                key={option.id}
                type="button"
                data-tv-focus
                data-focus-key={`library-tab-${option.id}`}
                onClick={() => setTab(option.id)}
                className={cn(
                  tvFocus('inline-flex h-9 items-center gap-2 rounded-[12px] px-3.5 font-display text-[11.5px] font-semibold xl:h-12 xl:gap-2.5 xl:rounded-[16px] xl:px-5 xl:text-[14px]'),
                  active
                    ? 'bg-[#2C1F26] text-volt shadow-[inset_0_0_0_1px_rgba(215,183,122,0.25)]'
                    : 'text-ivory/45 hover:bg-white/[0.04] hover:text-ivory',
                )}
              >
                <Icon className="h-3.5 w-3.5 xl:h-4 xl:w-4" fill={active ? 'currentColor' : 'none'} strokeWidth={1.8} />
                {option.label}
                <span
                  className={cn(
                    'grid min-w-5 place-items-center rounded-full px-1.5 py-0.5 font-mono text-[8px] tabular-nums xl:min-w-6 xl:text-[9px]',
                    active ? 'bg-volt/15 text-volt' : 'bg-white/[0.05] text-ivory/40',
                  )}
                >
                  {option.count}
                </span>
              </button>
            );
          })}
        </div>

        <span className="hidden font-display text-[9px] font-medium uppercase tracking-[0.12em] text-ivory/30 xl:block">
          {tab === 'continue' ? 'Right where you left off' : 'Saved for a future screening'}
        </span>
      </div>

      <section className="relative mt-5 xl:mt-8">
        {loading ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-x-4 gap-y-6 xl:grid-cols-[repeat(auto-fill,minmax(196px,1fr))] xl:gap-x-5 xl:gap-y-8">
            {Array.from({ length: 10 }).map((_, index) => (
              <TvCardSkeleton key={index} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="grid min-h-[28vh] place-items-center rounded-[22px] border border-white/[0.07] bg-night-900/30 px-6 py-7 text-center xl:min-h-[40vh] xl:rounded-[28px] xl:px-8 xl:py-12">
            <div className="max-w-lg">
              <span className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-[14px] border border-white/10 bg-white/[0.03] xl:mb-5 xl:h-14 xl:w-14 xl:rounded-[18px]">
                {tab === 'continue' ? (
                  <Play className="h-4 w-4 text-volt xl:h-6 xl:w-6" strokeWidth={1.6} />
                ) : (
                  <Bookmark className="h-4 w-4 text-volt xl:h-6 xl:w-6" strokeWidth={1.6} />
                )}
              </span>
              <p className="tv-editorial text-[28px] leading-none text-ivory xl:text-[38px]">
                {tab === 'continue' ? 'The projector is waiting.' : 'Your shelf is wide open.'}
              </p>
              <p className="mt-2 text-[12px] leading-relaxed text-ivory/42 xl:mt-3 xl:text-[14px]">
                {tab === 'continue'
                  ? 'Start a film or an episode and your place will be kept here automatically.'
                  : 'Add a title to your library from any details page and it will appear here.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-x-4 gap-y-6 [&>a]:w-full xl:grid-cols-[repeat(auto-fill,minmax(196px,1fr))] xl:gap-x-5 xl:gap-y-8">
            {items.map((media) => (
              <div key={`${media.kind}-${media.id}`} className="group/saved relative">
                <TvCard media={media} progress={progressFor(media.id)} />
                {tab === 'list' ? (
                  <button
                    type="button"
                    data-tv-focus
                    data-focus-key={`remove-${media.id}`}
                    aria-label={`Remove ${media.title} from my library`}
                    onClick={() => toggle(media.id)}
                    className={tvFocus(
                      'absolute right-3 top-3 z-30 grid h-10 w-10 place-items-center rounded-full border border-white/12 bg-night-950/90 text-ivory/65 opacity-0 shadow-menu hover:border-signal/60 hover:bg-signal hover:text-night-950 focus:border-signal focus:bg-signal focus:text-night-950 group-hover/saved:opacity-100 group-focus-within/saved:opacity-100',
                    )}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
