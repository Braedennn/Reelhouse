'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Check, ChevronDown, Server, Play, RefreshCw } from 'lucide-react';
import { fetchSources, fetchTitle } from '@/lib/api';
import { VideoPlayer } from '@/components/player/VideoPlayer';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cn, episodeLabel, findNextEpisode, formatBytes, formatRuntime, formatTime, isResumeWorthwhile } from '@/lib/utils';
import { usePrefs, getProgressFor, saveProgress, clearProgress } from '@/lib/store';
import { progressKey } from '@/lib/utils';
import type { PlaybackSource } from '@/lib/types';

export default function WatchPage() {
  return (
    <React.Suspense
      fallback={
        <div className="grid h-[70vh] place-items-center">
          <p className="eyebrow">Loading</p>
        </div>
      }
    >
      <WatchInner />
    </React.Suspense>
  );
}

function WatchInner() {
  const params = useParams<{ kind: string; id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();

  const kind = params.kind === 'tv' ? 'tv' : 'movie';
  const id = params.id;
  const season = Number(searchParams.get('s') ?? '1');
  const episode = Number(searchParams.get('e') ?? '1');
  const restart = searchParams.get('restart') === '1';

  const [prefs, setPrefs] = usePrefs();
  const [sourceIndex, setSourceIndex] = React.useState(0);
  const [serversOpen, setServersOpen] = React.useState(false);
  const [theater, setTheater] = React.useState(false);
  const playerStageRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (serversOpen) {
      document.getElementById('watch-servers')?.scrollIntoView({ block: 'nearest' });
    }
  }, [serversOpen]);

  const title = useQuery({
    queryKey: ['title', kind, id],
    queryFn: () => fetchTitle(id, kind),
  });

  const media = title.data?.media;
  const episodes = title.data?.episodes[season] ?? [];
  const current = episodes.find((entry) => entry.episodeNumber === episode);

  const sources = useQuery({
    queryKey: ['sources', kind, id, season, episode, prefs.preferredProvider],
    queryFn: () =>
      fetchSources({
        kind,
        id,
        title: media?.title ?? '',
        year: media?.year,
        season: kind === 'tv' ? season : undefined,
        episode: kind === 'tv' ? episode : undefined,
        episodeTitle: current?.title,
        runtimeMinutes: media?.runtime,
        preferredProvider: prefs.preferredProvider ?? undefined,
      }),
    enabled: Boolean(media?.title),
  });

  // A new episode starts on the best server again.
  React.useEffect(() => {
    setSourceIndex(0);
    setServersOpen(false);
  }, [kind, id, season, episode]);

  const pool = sources.data?.sources ?? [];
  const activeSource: PlaybackSource | undefined = pool[sourceIndex] ?? pool[0];
  const advanceSource = React.useCallback(() => {
    setSourceIndex((current) => {
      const next = pool.findIndex(
        (source, index) => index > current && source.alive !== false && !source.stale,
      );
      return next === -1 ? current : next;
    });
  }, [pool]);

  const primaryKey = progressKey(id, kind, kind === 'tv' ? season : undefined, kind === 'tv' ? episode : undefined);
  const savedProgress = React.useMemo(() => getProgressFor(primaryKey), [primaryKey]);
  const [startAt, setStartAt] = React.useState(0);

  React.useEffect(() => {
    if (restart) {
      if (savedProgress) clearProgress(primaryKey);
      setStartAt(0);
      return;
    }
    if (savedProgress && isResumeWorthwhile(savedProgress.t, savedProgress.dur)) {
      setStartAt(savedProgress.t);
    } else {
      setStartAt(0);
    }
  }, [primaryKey, restart, savedProgress]);

  const nextEpisode = React.useMemo(
    () => kind === 'tv' && title.data ? findNextEpisode(title.data, season, episode) : undefined,
    [episode, kind, season, title.data],
  );

  const goNext = React.useCallback(() => {
    if (!nextEpisode) return;
    router.push(`/watch/tv/${id}?s=${nextEpisode.seasonNumber}&e=${nextEpisode.episodeNumber}`);
  }, [id, nextEpisode, router]);

  const handleProgress = React.useCallback(
    (time: number, duration: number) => {
      if (!media) return;
      saveProgress(primaryKey, {
        t: time,
        dur: duration,
        season: kind === 'tv' ? season : undefined,
        episode: kind === 'tv' ? episode : undefined,
        episodeTitle: current?.title,
      });
    },
    [current?.title, episode, kind, media, primaryKey, season],
  );

  const handleEnded = React.useCallback((time: number, duration: number) => {
    saveProgress(primaryKey, {
      t: Number.isFinite(time) ? time : savedProgress?.t ?? 0,
      dur: Number.isFinite(duration) ? duration : savedProgress?.dur ?? 0,
      season: kind === 'tv' ? season : undefined,
      episode: kind === 'tv' ? episode : undefined,
      episodeTitle: current?.title,
      completed: true,
    });
    if (prefs.autoNext && nextEpisode) goNext();
  }, [current?.title, episode, goNext, kind, nextEpisode, prefs.autoNext, primaryKey, savedProgress, season]);

  if (title.isLoading) {
    return (
      <div className="mx-auto max-w-[1288px] space-y-6 px-6 pt-5">
        <div className="skeleton aspect-video max-h-[68vh] w-full rounded-2xl" />
        <div className="space-y-3 px-5">
          <div className="skeleton h-6 w-1/3 rounded" />
          <div className="skeleton h-4 w-1/2 rounded" />
        </div>
      </div>
    );
  }

  if (!media) {
    return (
      <div className="grid min-h-[60vh] place-items-center px-6">
        <p className="text-sm text-ink-400">That title is unavailable.</p>
      </div>
    );
  }

  const metadata = [
    media.year,
    formatRuntime(current?.runtime ?? media.runtime),
    media.genres?.slice(0, 3).join(' / '),
  ].filter(Boolean).join('  ·  ');
  const overview = current?.overview || media.overview;

  return (
    <div className={cn('pb-12', !theater && 'pt-5')}>
      {/* ---------- Player ---------- */}
      <div
        ref={playerStageRef}
        className={cn(
          'relative overflow-hidden bg-black [&:fullscreen]:h-screen [&:fullscreen]:w-screen [&:fullscreen]:max-w-none [&:fullscreen]:rounded-none [&:fullscreen>div]:max-h-none',
          theater
            ? 'h-[calc(100vh-3.5rem)]'
            : 'mx-auto w-[calc(100%-3rem)] max-w-[1240px] rounded-2xl ring-1 ring-white/10',
        )}
      >
        {activeSource ? (
          <VideoPlayer
            key={activeSource.id}
            className={theater ? undefined : 'max-h-[68vh]'}
            src={activeSource.proxyUrl}
            kind={activeSource.kind}
            poster={media.backdrop ?? media.poster}
            title={media.title}
            subtitle={
              kind === 'tv'
                ? `${episodeLabel(season, episode)} — ${current?.title ?? ''}`
                : media.year ? String(media.year) : undefined
            }
            subtitles={activeSource.subtitles}
            autoPlay={prefs.autoplay}
            startAt={startAt}
            preferredQuality={prefs.quality}
            playbackRate={prefs.playbackRate}
            skipIntro={prefs.skipIntro}
            skipOutro={prefs.skipOutro}
            theater={theater}
            onToggleTheater={() => setTheater((value) => !value)}
            nextLabel={nextEpisode ? nextEpisode.title : null}
            onNext={goNext}
            fullscreenTarget={playerStageRef}
            onProgress={handleProgress}
            onEnded={handleEnded}
            onFatalError={advanceSource}
          />
        ) : (
          <div className={cn("grid place-items-center", theater ? "h-full" : "aspect-video max-h-[68vh] w-full")}>
            {sources.isLoading ? (
              <div className="flex flex-col items-center gap-3">
                <span className="relative grid h-10 w-10 place-items-center">
                  <span className="absolute inset-0 animate-pulse-ring rounded-full border border-gold/60" />
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-gold" />
                </span>
                <p className="eyebrow">Finding sources</p>
              </div>
            ) : (
              <div className="max-w-md space-y-3 px-6 text-center">
                <p className="text-sm text-flare">
                  {sources.data?.state === 'empty'
                    ? 'No source is configured for this title.'
                    : 'No source answered.'}
                </p>
                <Button variant="outline" size="sm" onClick={() => void sources.refetch()}>
                  <RefreshCw className={cn('h-3.5 w-3.5', sources.isFetching && 'animate-spin')} />
                  Refresh
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mx-auto w-[calc(100%-3rem)] max-w-[1240px]">
        <div className="grid gap-5 py-6 md:grid-cols-[minmax(0,1fr)_auto] md:gap-10">
          <div className="min-w-0">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight text-ink-50">
              <Link href={`/title/${kind}/${id}`} title="View details"
                className="group inline-flex max-w-full items-center gap-2 rounded transition hover:text-gold focus-visible:ring-2 focus-visible:ring-gold">
                {media.title}
                <ArrowUpRight className="h-5 w-5 shrink-0 text-ink-400 group-hover:text-gold" />
              </Link>
            </h1>
            {kind === 'tv' && (
              <p className="mt-1 text-sm font-medium text-gold">
                {episodeLabel(season, episode)}{current?.title && ` — ${current.title}`}
              </p>
            )}
            {metadata && <p className="mt-2 text-[13px] text-ink-300">{metadata}</p>}
            {overview && <p className="mt-3 max-w-[76ch] text-sm leading-relaxed text-ink-400">{overview}</p>}
          </div>

          <div className="flex flex-col items-start gap-3 md:items-end">
            <button
              type="button"
              aria-expanded={serversOpen}
              aria-controls="watch-servers"
              onClick={() => setServersOpen(!serversOpen)}
              className="flex h-12 w-full items-center gap-3 rounded-xl border border-edge-hi bg-void-850 px-4 text-sm transition hover:bg-void-800 focus-visible:ring-2 focus-visible:ring-gold md:w-80"
            >
              <Server className="h-4 w-4 shrink-0 text-gold" />
              <span className="text-ink-400">Server</span>
              <span className="min-w-0 flex-1 truncate text-left font-medium">
                {activeSource?.providerLabel ?? (sources.isFetching ? 'Connecting…' : 'Unavailable')}
              </span>
              {activeSource && <span className="text-xs font-semibold text-gold">{activeSource.quality}</span>}
              <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', serversOpen && 'rotate-180')} />
            </button>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 [&_button]:gap-2 [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-0">
              <Switch label="Autoplay" checked={prefs.autoplay}
                onCheckedChange={(autoplay) => setPrefs({ autoplay })} />
              {kind === 'tv' && (
                <Switch label="Auto-next" checked={prefs.autoNext}
                  onCheckedChange={(autoNext) => setPrefs({ autoNext })} disabled={!nextEpisode} />
              )}
              <Switch label="Skip intro" checked={prefs.skipIntro}
                onCheckedChange={(skipIntro) => setPrefs({ skipIntro })} />
            </div>
            {savedProgress && startAt > 0 && (
              <Button variant="ghost" size="sm" onClick={() => {
                clearProgress(primaryKey);
                setStartAt(0);
              }}>
                Clear resume point ({formatTime(startAt)})
              </Button>
            )}
          </div>
        </div>

        <section id="watch-servers" hidden={!serversOpen} className="border-t border-edge py-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Servers <span className="ml-1 text-sm text-ink-400">{pool.length}</span></h2>
            <button type="button" disabled={sources.isFetching} onClick={() => void sources.refetch()}
              className="inline-flex items-center gap-2 rounded text-sm text-ink-300 hover:text-gold focus-visible:ring-2 focus-visible:ring-gold">
              <RefreshCw className={cn('h-4 w-4', sources.isFetching && 'animate-spin')} />
              Refresh
            </button>
          </div>
          {!pool.length && <p className="text-sm text-ink-400">{sources.isFetching ? 'Checking servers…' : 'No servers available.'}</p>}
          <div className="grid max-h-64 gap-2 overflow-y-auto p-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pool.map((source, index) => {
              const selected = source.id === activeSource?.id;
              return (
                <button key={source.id} type="button" aria-pressed={selected}
                  onClick={() => { setSourceIndex(index); setServersOpen(false); }}
                  className={cn('flex min-w-0 items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition focus-visible:ring-2 focus-visible:ring-gold',
                    selected ? 'border-gold/60 bg-gold/10' : 'border-edge bg-void-850 hover:border-edge-hi hover:bg-void-800')}>
                  {selected ? <Check className="h-4 w-4 shrink-0 text-gold" /> :
                    <span className="w-4 shrink-0 text-center font-mono text-xs text-ink-400">{index + 1}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{source.providerLabel}</span>
                    <span className="block truncate text-xs text-ink-400">
                      {[source.kind.toUpperCase(), source.latencyMs != null && `${source.latencyMs} ms`,
                        formatBytes(source.sizeBytes), source.stale && 'Cached', !source.alive && 'Unverified'].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className={cn('text-xs font-semibold', selected && 'text-gold')}>{source.quality}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* ---------- Episode rail ---------- */}
        {kind === 'tv' && episodes.length > 0 ? (
          <section className="border-t border-edge pt-5">
            <h2 className="mb-3 font-semibold">
              Season {season} · {episodes.length} {episodes.length === 1 ? 'episode' : 'episodes'}
            </h2>
            <div className="flex gap-3 overflow-x-auto pb-2">
              {episodes.map((entry) => {
                const active = entry.episodeNumber === episode;
                return (
                  <Link
                    key={entry.id}
                    href={`/watch/tv/${id}?s=${entry.seasonNumber}&e=${entry.episodeNumber}`}
                    className={cn(
                      'group relative w-[176px] shrink-0 overflow-hidden rounded-lg border transition-all duration-300 ease-out-expo hover:-translate-y-1',
                      active ? 'border-gold' : 'border-edge hover:border-edge-hi',
                    )}
                  >
                    <div className="relative aspect-video w-full bg-void-800">
                      {entry.still ? (
                        <Image
                          src={entry.still}
                          alt={entry.title}
                          fill
                          sizes="176px"
                          className="object-cover"
                        />
                      ) : null}
                      <div className="absolute inset-0 grid place-items-center bg-void-950/40 opacity-0 transition-opacity group-hover:opacity-100">
                        <span className="grid h-9 w-9 place-items-center rounded-md bg-gold text-void">
                          <Play className="h-4 w-4 translate-x-px" fill="currentColor" />
                        </span>
                      </div>
                      <span className="absolute left-1.5 top-1.5 rounded bg-void-950/85 px-1.5 py-0.5 font-mono text-[10px] text-ink-200">
                        E{entry.episodeNumber}
                      </span>
                    </div>
                    <p
                      className={cn(
                        'truncate px-2.5 py-2 text-[11px]',
                        active ? 'text-gold' : 'text-ink-200',
                      )}
                    >
                      {entry.title}
                    </p>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
