'use client';

// The TV title page: a full-bleed print, a paper poster plate, the primary
// ticket, and then the episode programme and ensemble. It is shared by the
// desktop TV route and the Android single-page boot.

import * as React from 'react';
import Image from 'next/image';
import { useQuery } from '@tanstack/react-query';
import { Check, Clock3, Play, Plus, RotateCcw, Star } from 'lucide-react';
import { fetchTitle } from '@/lib/api';
import { TvRow } from '@/components/tv/TvRow';
import { tvFocus } from '@/components/tv/TvShell';
import { useList, useProgressMap } from '@/lib/store';
import { useTvRoute } from '@/lib/tv-route';
import {
  cn,
  episodeLabel,
  findTitlePlayback,
  formatRating,
  formatRuntime,
  formatTime,
  formatYear,
  progressKey,
} from '@/lib/utils';
import type { MediaKind, MediaSummary } from '@/lib/types';

export function TvTitlePage() {
  const route = useTvRoute();
  const kind: MediaKind = route.kind === 'tv' ? 'tv' : 'movie';
  const id = route.id ?? '';

  const title = useQuery({
    queryKey: ['title', kind, id],
    queryFn: () => fetchTitle(id, kind),
    enabled: Boolean(id),
  });
  const { list, toggle } = useList();
  const progressMap = useProgressMap();
  const [seasonNumber, setSeasonNumber] = React.useState(1);
  const inList = list.includes(id);
  const playback = findTitlePlayback(progressMap, id, kind, title.data);
  const resume = playback.resume;

  React.useEffect(() => {
    const targetSeason = playback.season;
    const first = targetSeason !== undefined && (title.data?.episodes[targetSeason]?.length ?? 0) > 0
      ? targetSeason
      : title.data?.seasons[0]?.number;
    if (first !== undefined) setSeasonNumber(first);
  }, [title.data, playback.season]);

  const related = React.useMemo<MediaSummary[]>(() => {
    const data = title.data;
    if (!data) return [];
    const seen = new Set([id]);
    const result: MediaSummary[] = [];
    for (const item of [...data.similar, ...data.recommendations]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      result.push(item);
      if (result.length >= 14) break;
    }
    return result;
  }, [id, title.data]);

  const data = title.data;
  const media = data?.media;

  if (title.isLoading) {
    return (
      <div className="tv-grid relative flex min-h-[80vh] items-center justify-center overflow-clip px-12">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_75%_20%,rgba(215,183,122,0.08),transparent_45%)]" />
        <div className="relative z-10 text-center">
          <span className="mx-auto mb-6 block h-1 w-24 overflow-hidden rounded-full bg-white/10">
            <span className="tv-loader-bar block h-full w-1/3 rounded-full bg-volt" />
          </span>
          <p className="tv-kicker text-volt">Threading the projector</p>
          <p className="tv-editorial mt-2 text-[38px] leading-none text-ivory xl:mt-3 xl:text-[52px]">Loading the print</p>
        </div>
      </div>
    );
  }

  if (!media) {
    return (
      <div className="tv-grid grid min-h-[80vh] place-items-center px-12 text-center">
        <div className="max-w-lg rounded-[28px] border border-white/10 bg-night-900/90 p-10">
          <p className="tv-kicker text-signal">Missing reel</p>
          <h1 className="tv-editorial mt-2 text-[38px] leading-none text-ivory xl:mt-3 xl:text-[52px]">This title is off air.</h1>
          <p className="mt-3 text-[13px] text-ivory/55 xl:mt-4 xl:text-[15px]">The catalog could not return this title right now.</p>
        </div>
      </div>
    );
  }

  const backdrop = media.backdrop ?? media.poster;
  const rating = formatRating(media.rating);
  const year = formatYear(media.year);
  const runtime = formatRuntime(media.runtime);
  const genres = media.genres ?? [];
  const episodes = data?.episodes ?? {};
  const seasons = data?.seasons ?? [];
  const firstSeason = seasons.find((entry) => (episodes[entry.number]?.length ?? 0) > 0);
  const firstEpisode = firstSeason ? episodes[firstSeason.number]?.[0] : undefined;
  const playSeason = playback.season ?? firstEpisode?.seasonNumber ?? seasonNumber;
  const playEpisode = playback.episode ?? firstEpisode?.episodeNumber ?? 1;
  const playHref = kind === 'tv'
    ? `/tv/watch/tv/${id}?s=${playSeason}&e=${playEpisode}`
    : `/tv/watch/movie/${id}`;
  const restartHref = `${playHref}${kind === 'tv' ? '&' : '?'}restart=1`;
  const playLabel = resume
    ? kind === 'tv' ? `Continue ${episodeLabel(playSeason, playEpisode)}` : 'Continue watching'
    : kind === 'tv' && firstEpisode ? `Play ${episodeLabel(playSeason, playEpisode)}` : 'Play feature';
  const resumePercent = resume && resume.point.dur > 0
    ? Math.min(100, Math.max(2, (resume.point.t / resume.point.dur) * 100))
    : 0;

  return (
    <div className="pb-16">
      {/* ---------- The programme cover ---------- */}
      <section className="relative min-h-[480px] h-[78vh] max-h-[860px] w-full overflow-clip bg-night-950">
        {backdrop ? (
          <Image
            src={backdrop}
            alt={media.title}
            fill
            priority
            sizes="100vw"
            className="object-cover object-top"
          />
        ) : null}

        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(12,9,11,0.98)_0%,rgba(12,9,11,0.9)_28%,rgba(12,9,11,0.55)_60%,rgba(12,9,11,0.12)_90%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(12,9,11,0.52)_0%,transparent_22%,transparent_46%,rgba(12,9,11,0.97)_100%)]" />
        <div className="pointer-events-none absolute -left-20 bottom-0 h-[360px] w-[360px] rounded-full bg-signal/[0.13] blur-[100px]" />
        <div className="pointer-events-none absolute bottom-8 right-12 h-[280px] w-[340px] rounded-full bg-volt/[0.06] blur-[110px]" />

        <div className="absolute left-8 top-5 z-20 flex items-center gap-2.5 xl:left-12 xl:top-8 xl:gap-3">
          <span className="tv-kicker text-ivory/50">Reelhouse presents</span>
          <span className="h-px w-5 bg-ivory/20 xl:w-8" />
          <span className="font-display text-[9px] font-semibold uppercase tracking-[0.13em] text-volt xl:text-[11px] xl:tracking-[0.16em]">
            {kind === 'tv' ? 'A series in episodes' : 'A feature film'}
          </span>
        </div>

        <div className="absolute inset-x-0 bottom-0 z-20 flex items-end gap-5 px-8 pb-7 xl:gap-10 xl:px-12 xl:pb-12">
          {media.poster ? (
            <div className="relative hidden w-[144px] shrink-0 md:block xl:w-[220px]">
              <div className="rounded-[20px] border border-volt/25 bg-[#1B1218] p-1 shadow-[0_28px_60px_-22px_rgba(0,0,0,0.95)] xl:rounded-[26px] xl:p-1.5">
                <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[16px] bg-night-850 xl:rounded-[20px]">
                  <Image
                    src={media.poster}
                    alt={media.title}
                    fill
                    sizes="220px"
                    className="object-cover object-center"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-night-950/45 via-transparent to-transparent" />
                </div>
              </div>
              <span className="absolute -bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-volt px-2.5 py-0.5 font-display text-[7.5px] font-semibold uppercase tracking-[0.13em] text-night-950 shadow-lg ring-2 ring-night-950 xl:px-3 xl:py-1 xl:text-[9px]">
                The print
              </span>
            </div>
          ) : null}

          <div className="min-w-0 flex-1 pb-0.5">
            <div className="mb-3 flex flex-wrap items-center gap-1.5 xl:mb-4 xl:gap-2">
              {rating ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-volt px-2 py-1 font-mono text-[10px] font-semibold text-night-950 xl:gap-2 xl:rounded-[10px] xl:px-3 xl:py-1.5 xl:text-[12px]">
                  <Star className="h-3 w-3 xl:h-3.5 xl:w-3.5" fill="currentColor" />
                  {rating}
                </span>
              ) : null}
              {year ? (
                <span className="rounded-full border border-white/12 px-2.5 py-1 font-mono text-[8.5px] uppercase tracking-[0.1em] text-ivory/68 xl:px-3 xl:py-1.5 xl:text-[10px] xl:tracking-[0.14em]">
                  {year}
                </span>
              ) : null}
              {runtime ? (
                <span className="rounded-full border border-white/12 px-2.5 py-1 font-mono text-[8.5px] uppercase tracking-[0.1em] text-ivory/68 xl:px-3 xl:py-1.5 xl:text-[10px] xl:tracking-[0.14em]">
                  {runtime}
                </span>
              ) : null}
              {genres.slice(0, 2).map((genre) => (
                <span
                  key={genre}
                  className="hidden rounded-full border border-white/[0.09] bg-night-950/35 px-2.5 py-1 font-mono text-[8.5px] uppercase tracking-[0.1em] text-ivory/50 sm:inline xl:px-3 xl:py-1.5 xl:text-[10px] xl:tracking-[0.14em]"
                >
                  {genre}
                </span>
              ))}
            </div>

            {media.tagline ? (
              <p className="tv-editorial mb-1.5 text-[15px] italic leading-tight text-volt/82 xl:mb-2 xl:text-[21px]">{media.tagline}</p>
            ) : null}

            <h1 className="tv-editorial tv-title-shadow max-w-[570px] text-[40px] leading-[0.93] text-ivory md:text-[46px] xl:max-w-[980px] xl:text-[68px] 2xl:text-[78px]">
              {media.title}
            </h1>

            {media.overview ? (
              <p className="mt-3 line-clamp-2 max-w-[560px] text-[12.5px] leading-[1.55] text-ivory/75 xl:mt-5 xl:line-clamp-3 xl:max-w-[760px] xl:text-[15px] xl:leading-[1.65]">
                {media.overview}
              </p>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2.5 xl:mt-7 xl:gap-3">
              <a
                href={playHref}
                data-tv-focus
                data-tv-autofocus
                data-focus-key="title-play"
                className={tvFocus(
                  'group/play relative inline-flex h-11 items-center gap-2.5 overflow-hidden rounded-full bg-volt px-5 font-display text-[13px] font-semibold text-night-950 hover:bg-volt-300 xl:h-14 xl:gap-3 xl:px-7 xl:text-[16px]',
                )}
              >
                <span className="grid h-6 w-6 place-items-center rounded-full bg-night-950 text-volt xl:h-8 xl:w-8">
                  <Play className="h-3 w-3 translate-x-px xl:h-3.5 xl:w-3.5" fill="currentColor" />
                </span>
                {playLabel}
                {resume ? (
                  <span className="rounded-full bg-night-950/10 px-2 py-0.5 font-mono text-[8.5px] font-medium text-night-950/65 xl:px-2.5 xl:py-1 xl:text-[10px]">
                    {formatTime(resume.point.t)}
                  </span>
                ) : null}
                <span className="sheen-blade group-hover/play:translate-x-[520%] group-hover/play:opacity-100" />
              </a>

              {resume ? (
                <a
                  href={restartHref}
                  data-tv-focus
                  data-focus-key="title-restart"
                  className={tvFocus(
                    'inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-night-950/50 px-4 font-display text-[12.5px] font-medium text-ivory hover:border-white/25 hover:bg-night-850 xl:h-14 xl:gap-2.5 xl:px-6 xl:text-[15px]',
                  )}
                >
                  <RotateCcw className="h-3.5 w-3.5 text-ivory/70 xl:h-4 xl:w-4" />
                  Restart
                </a>
              ) : null}

              <button
                type="button"
                data-tv-focus
                data-focus-key="title-list"
                onClick={() => toggle(id)}
                className={tvFocus(
                  'inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-night-950/50 px-4 font-display text-[12.5px] font-medium text-ivory hover:border-white/25 hover:bg-night-850 xl:h-14 xl:gap-2.5 xl:px-6 xl:text-[15px]',
                )}
              >
                {inList ? <Check className="h-3.5 w-3.5 text-volt xl:h-4 xl:w-4" /> : <Plus className="h-3.5 w-3.5 text-ivory/70 xl:h-4 xl:w-4" />}
                {inList ? 'In my library' : 'Add to library'}
              </button>
            </div>

            {resume ? (
              <div className="mt-3 flex max-w-[360px] items-center gap-2.5 xl:mt-5 xl:max-w-[420px] xl:gap-3">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.04] xl:h-7 xl:w-7">
                  <Clock3 className="h-3 w-3 text-volt xl:h-[15px] xl:w-[15px]" strokeWidth={1.8} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center justify-between gap-4 font-mono text-[8px] uppercase tracking-[0.1em] text-ivory/45 xl:mb-1.5 xl:text-[9px] xl:tracking-[0.14em]">
                    <span>{kind === 'tv' ? `Season ${playSeason} · Episode ${playEpisode}` : 'Watch progress'}</span>
                    <span className="tabular-nums text-ivory/70">{Math.round(resumePercent)}%</span>
                  </div>
                  <span className="block h-1 overflow-hidden rounded-full bg-white/10 xl:h-1.5">
                    <span
                      className="block h-full rounded-full bg-gradient-to-r from-signal via-volt to-ivory shadow-[0_0_12px_rgba(215,183,122,0.55)]"
                      style={{ width: `${resumePercent}%` }}
                    />
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* ---------- Episodes ---------- */}
      {kind === 'tv' ? (
        <section className="mt-8 px-8 xl:mt-14 xl:px-12">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4 xl:mb-6 xl:gap-6">
            <div>
              <p className="tv-kicker mb-1.5 flex items-center gap-2 text-volt xl:mb-2">
                <span className="h-1 w-1 rounded-full bg-volt" />
                The programme
              </p>
              <div className="flex items-baseline gap-3 xl:gap-4">
                <h2 className="tv-editorial text-[32px] leading-none text-ivory xl:text-[48px]">Episodes</h2>
                <span className="font-display text-[8.5px] font-medium uppercase tracking-[0.11em] text-ivory/38 xl:text-[10px] xl:tracking-[0.15em]">
                  Season {seasonNumber} · {(episodes[seasonNumber] ?? []).length} episodes
                </span>
              </div>
            </div>

            {data && data.seasons.length > 1 ? (
              <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/[0.08] bg-night-900/65 p-1 xl:p-1.5">
                {data.seasons.map((seasonEntry) => {
                  const selected = seasonEntry.number === seasonNumber;
                  return (
                    <button
                      key={seasonEntry.number}
                      type="button"
                      data-tv-focus
                      data-focus-key={`season-${seasonEntry.number}`}
                      aria-pressed={selected}
                      onClick={() => setSeasonNumber(seasonEntry.number)}
                      className={cn(
                        tvFocus('shrink-0 rounded-full px-3 py-1.5 font-display text-[8.5px] font-semibold uppercase tracking-[0.09em] xl:px-4 xl:py-2 xl:text-[10px] xl:tracking-[0.13em]'),
                        selected
                          ? 'bg-volt text-night-950'
                          : 'text-ivory/48 hover:bg-white/[0.05] hover:text-ivory',
                      )}
                    >
                      Season {seasonEntry.number}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2 xl:gap-4">
            {(episodes[seasonNumber] ?? []).map((episode) => {
              const point = progressMap[progressKey(id, 'tv', episode.seasonNumber, episode.episodeNumber)];
              const progress = point && point.dur > 0 ? point.t / point.dur : undefined;
              return (
                <a
                  key={episode.id}
                  href={`/tv/watch/tv/${id}?s=${episode.seasonNumber}&e=${episode.episodeNumber}`}
                  data-tv-focus
                  data-focus-key={`episode-${episode.id}`}
                  className={tvFocus(
                    'group/ep flex min-h-[132px] items-stretch gap-4 rounded-[20px] border border-white/[0.07] bg-night-850/75 p-2.5 pr-3.5 hover:border-white/15 hover:bg-night-850 focus:border-volt/50 focus:bg-night-800 xl:min-h-[166px] xl:gap-5 xl:rounded-[24px] xl:p-3.5 xl:pr-5',
                  )}
                >
                  <div className="relative aspect-video w-[150px] shrink-0 self-center overflow-hidden rounded-[13px] border border-white/[0.07] bg-night-800 xl:w-[208px] xl:rounded-[17px]">
                    {episode.still ? (
                      <Image
                        src={episode.still}
                        alt={episode.title}
                        fill
                        sizes="208px"
                        className="object-cover transition-transform duration-700 ease-out-expo group-hover/ep:scale-105 group-focus/ep:scale-105"
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-[radial-gradient(circle_at_25%_20%,rgba(215,183,122,0.14),transparent_55%),linear-gradient(145deg,#241920,#120D10)]">
                        <span className="tv-editorial text-[28px] italic text-ivory/35 xl:text-[32px]">
                          {String(episode.episodeNumber).padStart(2, '0')}
                        </span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-night-950/75 via-transparent to-transparent" />
                    <span className="absolute left-2 top-2 rounded-full border border-white/10 bg-night-950/70 px-1.5 py-0.5 font-mono text-[8px] tracking-[0.1em] text-ivory/85 xl:left-2.5 xl:top-2.5 xl:px-2 xl:py-1 xl:text-[9px]">
                      E{String(episode.episodeNumber).padStart(2, '0')}
                    </span>
                    <span className="absolute inset-0 grid place-items-center bg-night-950/25 opacity-0 transition-opacity duration-300 group-hover/ep:opacity-100 group-focus/ep:opacity-100">
                      <span className="grid h-9 w-9 scale-90 place-items-center rounded-full bg-volt text-night-950 shadow-[0_12px_30px_-8px_rgba(215,183,122,0.7)] transition-transform duration-300 ease-out-expo group-hover/ep:scale-100 group-focus/ep:scale-100 xl:h-11 xl:w-11">
                        <Play className="h-3.5 w-3.5 translate-x-px xl:h-4 xl:w-4" fill="currentColor" />
                      </span>
                    </span>
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col py-1 xl:py-1.5">
                    <div className="flex items-center gap-2 font-display text-[8px] font-semibold uppercase tracking-[0.11em] text-ivory/36 xl:text-[9px] xl:tracking-[0.15em]">
                      <span className="text-volt/80">S{String(episode.seasonNumber).padStart(2, '0')}</span>
                      <span className="h-px w-3 bg-white/15 xl:w-4" />
                      <span>Episode {episode.episodeNumber}</span>
                      {episode.runtime ? <span className="ml-auto">{episode.runtime}m</span> : null}
                    </div>
                    <h3 className="mt-1.5 line-clamp-1 font-display text-[14.5px] font-semibold tracking-[-0.02em] text-ivory xl:mt-2 xl:text-[17px]">
                      {episode.title}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-[1.5] text-ivory/46 xl:mt-1.5 xl:text-[12.5px] xl:leading-[1.55]">
                      {episode.overview ?? episodeLabel(episode.seasonNumber, episode.episodeNumber)}
                    </p>
                    <div className="mt-auto pt-2 xl:pt-3">
                      {progress !== undefined && progress > 0.02 ? (
                        <div className="flex items-center gap-2.5">
                          <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                            <span
                              className="block h-full rounded-full bg-gradient-to-r from-signal via-volt to-ivory"
                              style={{ width: `${Math.min(100, progress * 100)}%` }}
                            />
                          </span>
                          <span className="font-mono text-[8.5px] tabular-nums text-ivory/45 xl:text-[9px]">
                            {Math.round(progress * 100)}%
                          </span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-2 font-display text-[8px] font-semibold uppercase tracking-[0.12em] text-ivory/28 transition-colors group-hover/ep:text-volt group-focus/ep:text-volt xl:text-[9px] xl:tracking-[0.15em]">
                          Play episode
                        </span>
                      )}
                    </div>
                  </div>
                </a>
              );
            })}
            {(episodes[seasonNumber] ?? []).length === 0 ? (
              <p className="col-span-full rounded-[20px] border border-white/[0.07] bg-night-850/65 px-5 py-7 text-[13px] text-ivory/50 xl:px-6 xl:py-10 xl:text-[15px]">
                No episodes are listed for this season.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* ---------- Cast ---------- */}
      {data && data.cast.length > 0 ? (
        <section className="mt-9 px-8 xl:mt-14 xl:px-12">
          <div className="mb-4 flex items-end gap-3 xl:mb-6 xl:gap-4">
            <div>
              <p className="tv-kicker mb-1.5 flex items-center gap-2 text-volt xl:mb-2">
                <span className="h-1 w-1 rounded-full bg-volt" />
                On the call sheet
              </p>
              <h2 className="tv-editorial text-[32px] leading-none text-ivory xl:text-[46px]">Cast</h2>
            </div>
            <span className="tv-hairline mb-1.5 h-px flex-1" />
            <span className="mb-1 hidden font-display text-[9px] font-medium uppercase tracking-[0.13em] text-ivory/30 xl:block">
              {data.cast.length} names
            </span>
          </div>

          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-2 xl:gap-4">
            {data.cast.slice(0, 18).map((member) => {
              const initials = member.name
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part[0]!.toUpperCase())
                .join('');
              return (
                <div key={member.id} className="w-[110px] shrink-0 xl:w-[148px]">
                  <div className="relative aspect-[4/5] overflow-hidden rounded-[15px] border border-white/[0.08] bg-night-850 xl:rounded-[18px]">
                    {member.profile ? (
                      <Image
                        src={member.profile}
                        alt={member.name}
                        fill
                        sizes="148px"
                        className="object-cover"
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-[radial-gradient(circle_at_25%_20%,rgba(215,183,122,0.16),transparent_55%),linear-gradient(145deg,#241920,#120D10)]">
                        <span className="tv-editorial text-[34px] italic text-ivory/55 xl:text-[42px]">{initials}</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-night-950/85 via-transparent to-transparent" />
                  </div>
                  <p className="mt-2 truncate font-display text-[11.5px] font-semibold text-ivory/95 xl:mt-2.5 xl:text-[13px]">{member.name}</p>
                  <p className="mt-0.5 truncate font-display text-[8px] font-medium uppercase tracking-[0.09em] text-ivory/38 xl:text-[9px] xl:tracking-[0.11em]">
                    {member.character || 'Cast'}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* ---------- More like this ---------- */}
      {related.length > 0 ? (
        <div className="mt-5 xl:mt-9">
          <TvRow
            title="More like this"
            eyebrow="If this one stays with you"
            items={related}
            description="Similar films and series"
          />
        </div>
      ) : null}
    </div>
  );
}
