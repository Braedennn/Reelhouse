'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { fetchTitle } from '@/lib/api';
import { PosterCard } from '@/components/media/PosterCard';
import { Button } from '@/components/ui/button';
import { useList, useProgressMap } from '@/lib/store';
import { formatTime, progressKey } from '@/lib/utils';
import type { MediaSummary } from '@/lib/types';

interface EnrichedEntry {
  readonly key: string;
  readonly id: string;
  readonly kind: 'movie' | 'tv';
  readonly season?: number;
  readonly episode?: number;
  readonly time: number;
  readonly duration: number;
  readonly media?: MediaSummary;
}

export default function LibraryPage() {
  const { list, toggle } = useList();
  const progressMap = useProgressMap();
  const [tab, setTab] = React.useState<'continue' | 'list'>('continue');

  // The continue-watching rail needs a title for every progress entry, so the
  // titles are fetched in one batch per unique id.
  const entries = React.useMemo<EnrichedEntry[]>(() => {
    const built: EnrichedEntry[] = [];
    for (const [key, point] of Object.entries(progressMap)) {
      if (point.completed) continue;
      const [kind, rawId, season, episode] = key.split(':');
      if (kind !== 'movie' && kind !== 'tv') continue;
      if (!rawId || !rawId.startsWith('tt')) continue;
      built.push({
        key,
        id: rawId,
        kind,
        season: season !== undefined ? Number(season) : undefined,
        episode: episode !== undefined ? Number(episode) : undefined,
        time: point.t,
        duration: point.dur,
      });
    }
    return built.sort(
      (a, b) => (progressMap[b.key]?.at ?? 0) - (progressMap[a.key]?.at ?? 0),
    );
  }, [progressMap]);

  const uniqueIds = React.useMemo(() => {
    const seen = new Set<string>();
    return entries
      .filter((entry) => {
        const key = `${entry.kind}-${entry.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 24);
  }, [entries]);

  // The saved list is bare IMDb ids — the kind is not stored beside them, so
  // each id resolves by trying the film database first and the series
  // database second (an id only lives in one).
  const listIds = React.useMemo(() => [...new Set(list)].slice(0, 48), [list]);

  const titles = useQuery({
    queryKey: [
      'library-titles',
      [...uniqueIds.map((entry) => `${entry.kind}-${entry.id}`), ...listIds.map((id) => `list-${id}`)].join(','),
    ],
    queryFn: async () => {
      const results = await Promise.all(
        uniqueIds.map(async (entry) => {
          try {
            return await fetchTitle(entry.id, entry.kind);
          } catch {
            return null;
          }
        }),
      );
      const map = new Map<string, MediaSummary>();
      for (let index = 0; index < uniqueIds.length; index++) {
        const details = results[index];
        if (details) map.set(`${uniqueIds[index]!.kind}-${uniqueIds[index]!.id}`, details.media);
      }
      return map;
    },
    enabled: uniqueIds.length > 0,
  });

  // Kind + artwork for every saved title, resolved in one pass.
  const listTitles = useQuery({
    queryKey: ['library-list-titles', listIds.join(',')],
    queryFn: async () => {
      const map = new Map<string, { media: MediaSummary; kind: 'movie' | 'tv' }>();
      await Promise.all(
        listIds.map(async (id) => {
          for (const kind of ['movie', 'tv'] as const) {
            try {
              const details = await fetchTitle(id, kind);
              map.set(id, { media: details.media, kind });
              return;
            } catch {
              // the id is not of this kind — try the next
            }
          }
        }),
      );
      return map;
    },
    enabled: listIds.length > 0,
  });

  const continueEntries = entries
    .map((entry) => ({
      ...entry,
      media:
        titles.data?.get(`${entry.kind}-${entry.id}`) ??
        ({ id: entry.id, kind: entry.kind, title: entry.id } satisfies MediaSummary),
    }))
    .filter((entry) => entry.media);

  return (
    <div className="px-5 py-8">
      <div className="mb-6 flex items-center gap-1 rounded-lg border border-edge bg-void-850 p-1 sm:w-fit">
        {(['continue', 'list'] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setTab(option)}
            className={
              tab === option
                ? 'rounded-md bg-void-700 px-4 py-1.5 text-[12px] font-medium text-ink-50'
                : 'rounded-md px-4 py-1.5 text-[12px] font-medium text-ink-400 transition hover:text-ink-100'
            }
          >
            {option === 'continue'
              ? `Continue watching${entries.length ? ` (${entries.length})` : ''}`
              : `My list${list.length ? ` (${list.length})` : ''}`}
          </button>
        ))}
      </div>

      {tab === 'continue' ? (
        continueEntries.length === 0 ? (
          <p className="text-sm text-ink-400">Nothing in progress yet.</p>
        ) : (
          <div className="space-y-2">
            {continueEntries.map((entry) => (
              <div
                key={entry.key}
                className="flex items-center gap-4 rounded-lg border border-edge bg-void-850 p-3"
              >
                {/* The wrapper matches the card's own width (sm = 132px): a narrower
                      box overflows into the text column and the two collide. */}
                  <div className="w-[132px] shrink-0">
                    {entry.media ? (
                      <PosterCard media={entry.media} size="sm" />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium text-ink-50">
                    {entry.media?.title ?? `Title ${entry.id}`}
                  </p>
                  <p className="mt-0.5 text-[12px] text-ink-500">
                    {entry.kind === 'tv' ? `S${entry.season ?? 1} · E${entry.episode ?? 1} · ` : ''}
                    {formatTime(entry.time)} of {formatTime(entry.duration)}
                  </p>
                  <div className="mt-2 h-1 w-full max-w-xs overflow-hidden rounded-full bg-void-700">
                    <div
                      className="h-full bg-gold"
                      style={{
                        width: `${Math.min(100, entry.duration > 0 ? (entry.time / entry.duration) * 100 : 0)}%`,
                      }}
                    />
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    asChild
                  >
                    <Link
                      href={
                        entry.kind === 'tv'
                          ? `/watch/tv/${entry.id}?s=${entry.season ?? 1}&e=${entry.episode ?? 1}`
                          : `/watch/movie/${entry.id}`
                      }
                    >
                      Resume
                    </Link>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : list.length === 0 ? (
        <p className="text-sm text-ink-400">Your list is empty.</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4">
          {listIds.map((id) => {
            const resolved = listTitles.data?.get(id);
            const media: MediaSummary =
              resolved?.media ?? ({ id, kind: 'movie', title: id } satisfies MediaSummary);
            const progressPoint = listTitles.data
              ? progressMap[progressKey(id, resolved?.kind ?? 'movie')]
              : undefined;
            return (
              <div key={id} className="group/saved relative">
                <PosterCard
                  media={media}
                  progress={
                    progressPoint && progressPoint.dur > 0
                      ? progressPoint.t / progressPoint.dur
                      : undefined
                  }
                />
                {/* Remove from the list — appears on hover, never in the way. */}
                <button
                  type="button"
                  aria-label={`Remove ${media.title} from my list`}
                  onClick={() => toggle(id)}
                  className="press absolute right-2 top-2 z-10 grid h-7 w-7 place-items-center rounded-md border border-edge bg-void-950/90 text-ink-400 opacity-0 shadow-menu transition-all duration-300 ease-out-expo hover:border-flare/50 hover:text-flare focus-visible:opacity-100 group-hover/saved:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
