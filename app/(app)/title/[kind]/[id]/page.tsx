'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, Play, Plus, RotateCcw, Star } from 'lucide-react';
import { fetchTitle } from '@/lib/api';
import { PosterCard } from '@/components/media/PosterCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useList, useProgressMap } from '@/lib/store';
import { progressKey } from '@/lib/utils';
import {
  backdropUrl,
  cn,
  episodeLabel,
  findTitlePlayback,
  formatRating,
  formatRuntime,
  formatTime,
  formatYear,
  posterUrl,
} from '@/lib/utils';
import type { Episode } from '@/lib/types';

export default function TitlePage() {
  const params = useParams<{ kind: string; id: string }>();
  const kind = params.kind === 'tv' ? 'tv' : 'movie';
  const id = params.id;

  const { data, isLoading, error } = useQuery({
    queryKey: ['title', kind, id],
    queryFn: () => fetchTitle(id, kind),
  });

  const { list, toggle } = useList();
  const progressMap = useProgressMap();
  const [seasonNumber, setSeasonNumber] = React.useState(1);
  const inList = list.includes(id);
  const playback = findTitlePlayback(progressMap, id, kind, data);
  const resume = playback.resume;

  React.useEffect(() => {
    if (!data || kind !== 'tv') return;
    const targetSeason = playback.season;
    const first = targetSeason !== undefined && (data.episodes[targetSeason]?.length ?? 0) > 0
      ? targetSeason
      : data.seasons[0]?.number;
    if (first !== undefined) setSeasonNumber(first);
  }, [data, kind, playback.season]);

  if (isLoading) {
    return (
      <div className="space-y-8">
        <div className="skeleton h-[46vh] w-full rounded-none" />
        <div className="space-y-4 px-5">
          <div className="skeleton h-7 w-1/3 rounded" />
          <div className="skeleton h-4 w-2/3 rounded" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="grid min-h-[60vh] place-items-center px-6">
        <p className="text-sm text-ink-400">
          {error instanceof Error ? error.message : 'That title is unavailable.'}
        </p>
      </div>
    );
  }

  const { media } = data;
  const backdrop = media.backdrop ?? media.poster;
  const episodes = data.episodes[seasonNumber] ?? [];
  const firstSeason = data.seasons.find((entry) => (data.episodes[entry.number]?.length ?? 0) > 0);
  const firstEpisode = firstSeason ? data.episodes[firstSeason.number]?.[0] : undefined;
  const playSeason = playback.season ?? firstEpisode?.seasonNumber ?? seasonNumber;
  const playEpisode = playback.episode ?? firstEpisode?.episodeNumber ?? 1;
  const playHref = kind === 'tv'
    ? `/watch/tv/${id}?s=${playSeason}&e=${playEpisode}`
    : `/watch/movie/${id}`;
  const restartHref = `${playHref}${kind === 'tv' ? '&' : '?'}restart=1`;
  const playLabel = resume
    ? kind === 'tv' ? `Continue ${episodeLabel(playSeason, playEpisode)}` : 'Continue'
    : kind === 'tv' && firstEpisode ? `Play ${episodeLabel(playSeason, playEpisode)}` : 'Play';

  return (
    <div className="pb-20">
      {/* ---------- Backdrop ---------- */}
      <section className="relative h-[46vh] min-h-[360px] w-full overflow-hidden border-b border-edge">
        {backdrop ? (
          <Image
            src={backdropUrl(backdrop) ?? ''}
            alt={media.title}
            fill
            priority
            sizes="100vw"
            className="object-cover object-top"
          />
        ) : (
          <div className="h-full w-full bg-void-800" />
        )}
        <div className="absolute inset-0 bg-beam-left" />
        <div className="absolute inset-x-0 bottom-0 h-32 bg-beam-bottom" />
      </section>

      {/* ---------- Head ---------- */}
      <section className="relative -mt-40 px-5">
        <div className="flex flex-col gap-8 lg:flex-row">
          <div className="w-[190px] shrink-0">
            <div className="group/poster relative aspect-[2/3] overflow-hidden rounded-lg border border-edge shadow-lift transition-all duration-500 ease-out-expo hover:-translate-y-1 hover:border-edge-hi hover:shadow-[0_1px_0_0_rgba(255,255,255,0.06)_inset,0_32px_64px_-20px_rgba(0,0,0,0.95),0_0_0_1px_rgba(245,181,68,0.16)]">
              {media.poster ? (
                <Image
                  src={posterUrl(media.poster) ?? ''}
                  alt={media.title}
                  fill
                  sizes="190px"
                  className="object-cover transition-transform duration-700 ease-out-expo group-hover/poster:scale-[1.04]"
                />
              ) : (
                <div className="grid h-full place-items-center text-xs text-ink-500">No art</div>
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1 pt-24">
            {media.tagline ? (
              <p className="mb-2 text-[13px] italic text-gold">{media.tagline}</p>
            ) : null}
            <h1 className="text-shadow-hard text-3xl font-bold leading-tight tracking-tight text-ink-50 sm:text-4xl">
              {media.title}
            </h1>

            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              {formatYear(media.year) ? <span className="text-[13px] text-ink-300">{formatYear(media.year)}</span> : null}
              {formatRating(media.rating) ? (
                <span className="flex items-center gap-1 text-[13px] text-ink-200">
                  <Star className="h-3.5 w-3.5 text-gold" fill="currentColor" />
                  {formatRating(media.rating)}
                  {media.voteCount ? <span className="text-ink-500">({media.voteCount.toLocaleString()})</span> : null}
                </span>
              ) : null}
              {formatRuntime(media.runtime) ? (
                <span className="text-[13px] text-ink-400">{formatRuntime(media.runtime)}</span>
              ) : null}
              {data.status ? <Badge>{data.status}</Badge> : null}
              {(media.genres ?? []).slice(0, 4).map((genre) => (
                <Badge key={genre} tone="outline">
                  {genre}
                </Badge>
              ))}
            </div>

            {media.overview ? (
              <p className="selectable mt-4 max-w-2xl text-[14px] leading-relaxed text-ink-200">
                {media.overview}
              </p>
            ) : null}

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Button
                variant="primary"
                size="lg"
                asChild
                className="min-w-[140px]"
              >
                <Link href={playHref} className="group/play relative overflow-hidden">
                  <Play className="h-4 w-4 transition-transform duration-300 ease-out-expo group-hover/play:scale-125" fill="currentColor" />
                  {playLabel}
                  {resume ? (
                    <span className="ml-1 text-[11px] font-normal text-void/70">{formatTime(resume.point.t)}</span>
                  ) : null}
                  {/* One light pass when the pointer lands. */}
                  <span className="sheen-blade group-hover/play:translate-x-[420%] group-hover/play:opacity-100" />
                </Link>
              </Button>
              {resume ? (
                <Button variant="outline" size="lg" asChild>
                  <Link href={restartHref}>
                    <RotateCcw className="h-4 w-4" />
                    Restart
                  </Link>
                </Button>
              ) : null}
              <Button variant="outline" size="lg" onClick={() => toggle(id)}>
                {inList ? <Check className="h-4 w-4 text-jade" /> : <Plus className="h-4 w-4" />}
                {inList ? 'In my list' : 'My list'}
              </Button>
              {data.trailer ? (
                <Button variant="outline" size="lg" asChild>
                  <a
                    href={`https://www.youtube.com/watch?v=${data.trailer.key}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Trailer
                  </a>
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Series: episode picker ---------- */}
      {kind === 'tv' && data.seasons.length > 0 ? (
        <section className="mt-14 px-5">
          <div className="mb-4 flex items-center gap-3">
            <h2 className="eyebrow">Episodes</h2>
            <SeasonPicker
              seasons={data.seasons}
              value={seasonNumber}
              onChange={setSeasonNumber}
            />
          </div>

          <div className="overflow-hidden rounded-xl border border-edge">
            {episodes.map((episode, index) => (
              <EpisodeRow
                key={episode.id}
                episode={episode}
                title={media.title}
                id={id}
                last={index === episodes.length - 1}
                progress={
                  progressMap[progressKey(id, 'tv', episode.seasonNumber, episode.episodeNumber)]
                }
              />
            ))}
            {episodes.length === 0 ? (
              <p className="px-5 py-8 text-sm text-ink-400">No episodes listed for this season.</p>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* ---------- Cast ---------- */}
      {data.cast.length > 0 ? (
        <section className="mt-14 px-5">
          <h2 className="eyebrow mb-4">Cast</h2>
          <div className="no-scrollbar flex gap-4 overflow-x-auto pb-2">
            {data.cast.map((member) => {
                const initials = member.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part[0]!.toUpperCase())
                  .join('');
                return (
                  <div key={member.id} className="group/cast w-[104px] shrink-0 text-center">
                    <div className="relative mx-auto aspect-square w-[88px] overflow-hidden rounded-full border border-edge bg-void-800 transition-all duration-300 ease-out-expo group-hover/cast:-translate-y-1 group-hover/cast:border-gold/40 group-hover/cast:shadow-[0_16px_36px_-16px_rgba(0,0,0,0.95)]">
                      {member.profile ? (
                        <Image
                          src={member.profile}
                          alt={member.name}
                          fill
                          sizes="88px"
                          className="object-cover transition-transform duration-500 ease-out-expo group-hover/cast:scale-105"
                        />
                      ) : (
                        // No portrait on file: initials carry the slot.
                        <span className="grid h-full w-full place-items-center text-[20px] font-semibold text-ink-500">
                          {initials}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 truncate text-[13px] font-medium text-ink-100">
                      {member.name}
                    </p>
                    <p className="truncate text-[11px] text-ink-500">{member.character}</p>
                  </div>
                );
              })}
          </div>
        </section>
      ) : null}

      {/* ---------- Collection ---------- */}
      {data.collection && data.collection.parts.length > 1 ? (
        <section className="mt-14 px-5">
          <h2 className="eyebrow mb-4">{data.collection.name}</h2>
          <div className="no-scrollbar flex gap-3.5 overflow-x-auto pb-2">
            {data.collection.parts.map((part) => (
              <PosterCard key={`${part.kind}-${part.id}`} media={part} />
            ))}
          </div>
        </section>
      ) : null}

      {/* ---------- Similar ---------- */}
      {data.recommendations.length > 0 ? (
        <section className="mt-14 px-5">
          <h2 className="eyebrow mb-4">More like this</h2>
          <div className="no-scrollbar flex gap-3.5 overflow-x-auto pb-2">
            {data.recommendations.slice(0, 18).map((part) => (
              <PosterCard key={`${part.kind}-${part.id}`} media={part} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function SeasonPicker({
  seasons,
  value,
  onChange,
}: {
  seasons: readonly { number: number; name: string; episodeCount: number }[];
  value: number;
  onChange: (value: number) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const current = seasons.find((season) => season.number === value);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((state) => !state)}
        className="inline-flex items-center gap-2 rounded-lg border border-edge bg-void-850 px-3.5 py-2 text-[13px] text-ink-100 transition hover:border-edge-hi"
      >
        {current?.name ?? `Season ${value}`}
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="menu-panel absolute left-0 top-[calc(100%+6px)] z-40 w-56 animate-scale-in">
            {seasons.map((season) => (
              <button
                key={season.number}
                type="button"
                onClick={() => {
                  onChange(season.number);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors',
                  season.number === value
                    ? 'bg-void-700 text-gold'
                    : 'text-ink-300 hover:bg-void-800 hover:text-ink-50',
                )}
              >
                <span className="truncate">{season.name}</span>
                <span className="shrink-0 font-mono text-[10px] text-ink-500">
                  {season.episodeCount} ep
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function EpisodeRow({
  episode,
  title,
  id,
  last,
  progress,
}: {
  episode: Episode;
  title: string;
  id: string;
  last: boolean;
  progress?: { t: number; dur: number };
}) {
  const href = `/watch/tv/${id}?s=${episode.seasonNumber}&e=${episode.episodeNumber}`;
  const fraction = progress && progress.dur > 0 ? progress.t / progress.dur : 0;

  return (
    <Link
      href={href}
      className={cn(
        'group flex items-center gap-4 bg-void-850 px-4 py-3 transition-all duration-300 ease-out-expo hover:translate-x-0.5 hover:bg-void-800',
        !last && 'border-b border-edge',
      )}
    >
      <span className="w-8 shrink-0 text-center font-mono text-[13px] text-ink-500">
        {episode.episodeNumber}
      </span>

      <div className="relative aspect-video w-[132px] shrink-0 overflow-hidden rounded-md border border-edge bg-void-800">
        {episode.still ? (
          <Image
            src={episode.still}
            alt={episode.title}
            fill
            sizes="132px"
            className="object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : null}
        <div className="absolute inset-0 grid place-items-center bg-void-950/40 opacity-0 transition-opacity group-hover:opacity-100">
          <span className="grid h-9 w-9 scale-75 place-items-center rounded-md bg-gold text-void shadow-glow transition-transform duration-300 ease-out-expo group-hover:scale-100">
            <Play className="h-4 w-4 translate-x-px" fill="currentColor" />
          </span>
        </div>
        {fraction > 0.02 ? (
          <span className="absolute inset-x-0 bottom-0 h-[3px] bg-void-950/80">
            <span className="block h-full bg-gold" style={{ width: `${fraction * 100}%` }} />
          </span>
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-ink-100 group-hover:text-white">
          {episode.title}
        </p>
        <p className="selectable mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-ink-400">
          {episode.overview || 'No synopsis for this episode.'}
        </p>
      </div>

      <span className="shrink-0 font-mono text-[11px] text-ink-500">
        {formatRuntime(episode.runtime) ?? episodeLabel(episode.seasonNumber, episode.episodeNumber)}
      </span>
    </Link>
  );
}
