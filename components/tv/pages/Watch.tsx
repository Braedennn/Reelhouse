'use client';

// The TV watch screen: the player owns every pixel, the way a television
// does. Shared by the desktop's route and the Android boot.

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Play } from 'lucide-react';
import { VideoPlayer } from '@/components/player/VideoPlayer';
import { NativeWatchPlayer } from '@/components/player/NativeWatchPlayer';
import { TvRailMark, tvFocus } from '@/components/tv/TvShell';
import { fetchSources, fetchTitle } from '@/lib/api';
import { isAndroid } from '@/lib/android/http';
import { getProgressFor, saveProgress, clearProgress, usePrefs } from '@/lib/store';
import { useTvRoute } from '@/lib/tv-route';
import { episodeLabel, findNextEpisode, isResumeWorthwhile, progressKey } from '@/lib/utils';
import type { MediaKind } from '@/lib/types';

export function TvWatchPage() {
  const route = useTvRoute();
  const router = useRouter();
  const kind: MediaKind = route.kind === 'tv' ? 'tv' : 'movie';
  const id = route.id ?? '';
  const season = route.season ?? 1;
  const episode = route.episode ?? 1;
  const restart = route.restart === true;

  const [prefs] = usePrefs();
  const [sourceIndex, setSourceIndex] = React.useState(0);
  const playerStageRef = React.useRef<HTMLDivElement>(null);
  const title = useQuery({
    queryKey: ['title', kind, id],
    queryFn: () => fetchTitle(id, kind),
    enabled: Boolean(id),
  });

  const media = title.data?.media;
  const current = title.data?.episodes[season]?.find((entry) => entry.episodeNumber === episode);
  const nextEpisode = React.useMemo(
    () => kind === 'tv' && title.data ? findNextEpisode(title.data, season, episode) : undefined,
    [episode, kind, season, title.data],
  );
  const sources = useQuery({
    queryKey: ['sources', kind, id, season, episode, prefs.preferredProvider, prefs.quality],
    queryFn: () =>
      fetchSources({
        kind,
        id,
        title: media?.title ?? '',
        year: media?.year,
        runtimeMinutes: media?.runtime,
        season: kind === 'tv' ? season : undefined,
        episode: kind === 'tv' ? episode : undefined,
        preferredProvider: prefs.preferredProvider ?? undefined,
        preferredQuality: prefs.quality,
      }),
    enabled: Boolean(media?.title),
  });

  const primaryKey = progressKey(id, kind, kind === 'tv' ? season : undefined, kind === 'tv' ? episode : undefined);
  const saved = React.useMemo(() => getProgressFor(primaryKey), [primaryKey]);
  const [startAt, setStartAt] = React.useState(0);
  React.useEffect(() => {
    if (restart) {
      if (saved) clearProgress(primaryKey);
      setStartAt(0);
      return;
    }
    if (saved && isResumeWorthwhile(saved.t, saved.dur)) {
      setStartAt(saved.t);
    } else {
      setStartAt(0);
    }
  }, [primaryKey, restart, saved]);

  const pool = sources.data?.sources ?? [];
  const activeSourceIndex = sourceIndex < pool.length ? sourceIndex : 0;
  const source = pool[activeSourceIndex];
  const advanceSource = React.useCallback(() => {
    const next = pool.findIndex(
      (entry, index) => index > activeSourceIndex && entry.alive !== false && !entry.stale,
    );
    if (next !== -1) setSourceIndex(next);
  }, [activeSourceIndex, pool]);

  React.useEffect(() => {
    setSourceIndex(0);
  }, [kind, id, season, episode, prefs.preferredProvider, prefs.quality]);

  const handleProgress = React.useCallback(
    (time: number, duration: number) => {
      saveProgress(primaryKey, {
        t: time,
        dur: duration,
        season: kind === 'tv' ? season : undefined,
        episode: kind === 'tv' ? episode : undefined,
        episodeTitle: current?.title,
      });
    },
    [current?.title, episode, kind, primaryKey, season],
  );

  const goNext = React.useCallback(() => {
    if (!nextEpisode) return;
    router.push(`/tv/watch/tv/${id}?s=${nextEpisode.seasonNumber}&e=${nextEpisode.episodeNumber}`);
  }, [id, nextEpisode, router]);

  const handleEnded = React.useCallback((time: number, duration: number) => {
    saveProgress(primaryKey, {
      t: Number.isFinite(time) ? time : saved?.t ?? 0,
      dur: Number.isFinite(duration) ? duration : saved?.dur ?? 0,
      season: kind === 'tv' ? season : undefined,
      episode: kind === 'tv' ? episode : undefined,
      episodeTitle: current?.title,
      completed: true,
    });
    if (nextEpisode) {
      if (prefs.autoNext) {
        goNext();
        return;
      }
      // The web player leaves its Up next panel up. Android's native activity
      // has already closed, so it returns to details instead.
      if (!isAndroid()) return;
    }
    router.push(`/tv/title/${kind}/${id}`);
  }, [current?.title, episode, goNext, id, kind, nextEpisode, prefs.autoNext, primaryKey, router, saved, season]);

  const handleClose = React.useCallback(() => {
    router.push(`/tv/title/${kind}/${id}`);
  }, [router, kind, id]);

  return (
    <div ref={playerStageRef} className="h-screen w-screen bg-black">
      {!source ? (
        sources.isLoading ? (
          <div className="tv-page relative flex h-screen w-screen flex-col overflow-clip">
            <div className="tv-grid pointer-events-none absolute inset-0 opacity-55" />
            <div className="tv-scanline pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-30" />
            <div className="pointer-events-none absolute left-1/2 top-1/2 h-[620px] w-[900px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-volt/[0.055] blur-[130px]" />

            <header className="relative z-10 flex items-center justify-between px-7 pt-5 xl:px-12 xl:pt-9">
              <div className="flex items-center gap-3">
                <TvRailMark compact />
                <div>
                  <p className="font-display text-[13px] font-bold leading-none tracking-[0.14em] text-ivory xl:text-[15px]">REELHOUSE</p>
                  <p className="mt-1.5 font-display text-[7px] font-medium uppercase tracking-[0.18em] text-ivory/35 xl:text-[8px]">Projection in progress</p>
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-volt" />
                <span className="font-display text-[8.5px] font-medium uppercase tracking-[0.12em] text-ivory/35 xl:text-[10px]">Source scan live</span>
              </div>
            </header>

            <main className="relative z-10 flex flex-1 items-center justify-center px-8">
              <div className="w-full max-w-[760px] text-center">
                <div className="relative mx-auto mb-5 aspect-video w-[370px] overflow-hidden rounded-[22px] border border-white/10 bg-[linear-gradient(145deg,#241920_0%,#0C090B_58%,#1A1318_100%)] shadow-[0_32px_80px_-28px_rgba(0,0,0,0.95)] xl:mb-9 xl:w-[540px] xl:rounded-[30px]">
                  <div className="tv-grid absolute inset-0 opacity-80" />
                  <div className="tv-scanline pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-40" />
                  <div className="absolute left-4 top-4 flex items-center gap-2 xl:left-6 xl:top-6">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-volt" />
                    <span className="font-display text-[8px] font-medium uppercase tracking-[0.14em] text-ivory/48 xl:text-[9px]">Finding sources</span>
                  </div>
                  <div className="absolute right-4 top-4 font-display text-[8px] font-medium uppercase tracking-[0.14em] text-volt/70 xl:right-6 xl:top-6 xl:text-[9px]">
                    Private screening
                  </div>
                  <div className="absolute inset-0 grid place-items-center">
                    <span className="relative grid h-16 w-16 place-items-center rounded-full border border-volt/25 bg-volt/[0.08] text-volt shadow-[0_0_50px_-14px_rgba(215,183,122,0.7)] xl:h-24 xl:w-24">
                      <span className="absolute -inset-3 animate-ping rounded-full border border-volt/10 xl:-inset-4" />
                      <Play className="h-5 w-5 translate-x-0.5 xl:h-8 xl:w-8 xl:translate-x-1" fill="currentColor" />
                    </span>
                  </div>
                  <div className="absolute inset-x-6 bottom-4 flex h-4 items-end justify-center gap-1 xl:bottom-8 xl:gap-1.5">
                    {[6, 12, 8, 15, 10, 14, 7, 11, 5, 9].map((height, barIndex) => (
                      <span
                        key={barIndex}
                        className="w-1 animate-pulse rounded-full bg-volt/70 xl:w-1.5"
                        style={{ height: `${height}px`, animationDelay: `${barIndex * 110}ms` }}
                      />
                    ))}
                  </div>
                </div>

                <p className="tv-kicker text-volt">Finding sources</p>
                <h1 className="tv-editorial mt-2 text-[38px] leading-[0.92] text-ivory xl:mt-3 xl:text-[62px] xl:leading-[0.9]">
                  Tuning <span className="italic text-volt/90">the signal.</span>
                </h1>
                <p className="mx-auto mt-2.5 max-w-[450px] text-[11.5px] leading-relaxed text-ivory/44 xl:mt-4 xl:max-w-[540px] xl:text-[14px] xl:text-ivory/48">
                  Checking playlists, measuring picture speed, and locking onto an English audio track before the curtain goes up.
                </p>

                <div className="mx-auto mt-4 h-1 w-[230px] overflow-hidden rounded-full bg-white/10 xl:mt-7 xl:w-[300px]">
                  <span className="tv-loader-bar block h-full w-1/4 rounded-full bg-gradient-to-r from-signal via-volt to-ivory shadow-[0_0_14px_rgba(215,183,122,0.5)]" />
                </div>
              </div>
            </main>

            <footer className="relative z-10 flex items-center justify-between px-7 pb-5 font-display text-[7.5px] font-medium uppercase tracking-[0.13em] text-ivory/24 xl:px-12 xl:pb-8 xl:text-[9px] xl:tracking-[0.16em]">
              <span>Reelhouse private screening</span>
              <span>English audio preferred · fastest source first</span>
            </footer>
          </div>
        ) : (
          <div className="tv-page relative grid h-screen w-screen place-items-center overflow-clip px-12 text-center">
            <div className="tv-grid pointer-events-none absolute inset-0 opacity-45" />
            <div className="pointer-events-none absolute left-1/2 top-1/2 h-[460px] w-[620px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-volt/[0.06] blur-[120px]" />
            <div className="relative z-10 max-w-xl rounded-[24px] border border-white/[0.09] bg-night-900/85 p-6 shadow-[0_40px_100px_-30px_rgba(0,0,0,0.95)] xl:rounded-[32px] xl:p-10">
              <span className="mx-auto mb-4 grid h-11 w-11 place-items-center rounded-[15px] border border-white/10 bg-white/[0.03] text-volt xl:mb-6 xl:h-16 xl:w-16 xl:rounded-[20px]">
                <Play className="h-4 w-4 translate-x-0.5 xl:h-6 xl:w-6" fill="currentColor" />
              </span>
              <p className="tv-kicker text-signal">Nothing scheduled</p>
              <h1 className="tv-editorial mt-2 text-[34px] leading-[0.92] text-ivory xl:mt-3 xl:text-[52px]">No print for this one.</h1>
              <p className="mx-auto mt-2.5 max-w-md text-[11.5px] leading-relaxed text-ivory/44 xl:mt-4 xl:text-[14px] xl:text-ivory/48">
                No playable source answered for this title. Try again from its details page, or choose something else for tonight.
              </p>
              <button
                type="button"
                data-tv-focus
                data-focus-key="native-player-back"
                onClick={() => router.push(`/tv/title/${kind}/${id}`)}
                className={tvFocus(
                  'mx-auto mt-4 inline-flex h-10 items-center gap-2 rounded-full border border-white/12 bg-white/[0.03] px-5 font-display text-[12px] font-semibold text-ivory hover:border-white/25 hover:bg-white/[0.06] xl:mt-7 xl:h-12 xl:gap-2.5 xl:px-6 xl:text-[14px]',
                )}
              >
                <ArrowLeft className="h-4 w-4 text-volt" />
                Back to title
              </button>
            </div>
          </div>
        )
      ) : isAndroid() ? (
        <NativeWatchPlayer
          key={source.id}
          src={source.proxyUrl}
          kind={source.kind}
          subtitles={source.subtitles}
          title={media?.title}
          startAt={startAt}
          preferredQuality={prefs.quality}
          autoPlay={prefs.autoplay}
          pictureFit={prefs.fit}
          onProgress={handleProgress}
          onEnded={handleEnded}
          onClose={handleClose}
          onFatalError={advanceSource}
        />
      ) : (
        <VideoPlayer
          key={source.id}
          src={source.proxyUrl}
          kind={source.kind}
          poster={media?.backdrop ?? media?.poster}
          title={media?.title}
          subtitle={kind === 'tv' ? `S${season} · E${episode}` : media?.year ? String(media.year) : undefined}
          subtitles={source.subtitles}
          autoPlay={prefs.autoplay}
          startAt={startAt}
          preferredQuality={prefs.quality}
          playbackRate={prefs.playbackRate}
          skipIntro={prefs.skipIntro}
          skipOutro={prefs.skipOutro}
          // A television shows the video whole: the picture fills the screen,
          // whatever aspect the film was shot in.
          forceFill
          nextLabel={nextEpisode ? `${episodeLabel(nextEpisode.seasonNumber, nextEpisode.episodeNumber)} — ${nextEpisode.title}` : null}
          onNext={goNext}
          fullscreenTarget={playerStageRef}
          onProgress={handleProgress}
          onEnded={handleEnded}
          onFatalError={advanceSource}
        />
      )}
    </div>
  );
}