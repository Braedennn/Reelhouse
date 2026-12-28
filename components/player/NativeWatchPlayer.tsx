'use client';

import * as React from 'react';
import { AlertTriangle, ArrowLeft, Clapperboard, Play, RotateCcw } from 'lucide-react';
import { closeNativePlayer, playNative } from '@/lib/android/native-player';
import { TvRailMark, tvFocus } from '@/components/tv/TvShell';
import type { StreamKind, SubtitleTrack } from '@/lib/types';

interface NativeWatchPlayerProps {
  readonly src: string;
  readonly kind: StreamKind;
  readonly subtitles?: readonly SubtitleTrack[];
  readonly title?: string;
  readonly startAt: number;
  readonly preferredQuality: string;
  readonly autoPlay: boolean;
  readonly pictureFit: 'contain' | 'cover';
  readonly onProgress: (time: number, duration: number) => void;
  readonly onEnded: (position: number, duration: number) => void;
  readonly onClose: () => void;
  readonly onFatalError: (message: string) => void;
}

/** Media3 owns the picture; this WebView surface is the short overture before it. */
export function NativeWatchPlayer(props: NativeWatchPlayerProps) {
  const [attempt, setAttempt] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const callbacks = React.useRef(props);
  callbacks.current = props;

  React.useEffect(() => {
    let cancelled = false;
    setError(null);

    void playNative(
      {
        src: props.src,
        kind: props.kind,
        subtitles: props.subtitles,
        title: props.title,
        startAt: props.startAt,
        preferredQuality: props.preferredQuality,
        autoPlay: props.autoPlay,
        pictureFit: props.pictureFit,
      },
      ({ position, duration }) => {
        if (!cancelled && duration > 0) callbacks.current.onProgress(position, duration);
      },
    )
      .then((result) => {
        if (cancelled) return;
        if (result.duration > 0) callbacks.current.onProgress(result.position, result.duration);
        if (result.error) {
          setError(result.error);
          callbacks.current.onFatalError(result.error);
        } else if (result.ended) {
          callbacks.current.onEnded(result.position, result.duration);
        } else {
          callbacks.current.onClose();
        }
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        const message = reason instanceof Error ? reason.message : 'Native playback failed.';
        setError(message);
        callbacks.current.onFatalError(message);
      });

    return () => {
      cancelled = true;
      void closeNativePlayer();
    };
    // A new source or an explicit retry starts a new native activity. Callback
    // and preference updates must not interrupt the picture underneath it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.src, props.title, props.startAt, props.preferredQuality, attempt]);

  return (
    <div className="tv-page relative flex h-screen w-screen items-center justify-center overflow-clip px-12 text-center">
      <div className="tv-grid pointer-events-none absolute inset-0 opacity-55" />
      <div className="tv-scanline pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-25" />
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[600px] w-[900px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-volt/[0.055] blur-[130px]" />

      <header className="absolute left-7 top-5 z-10 flex items-center gap-3 xl:left-12 xl:top-9">
        <TvRailMark compact />
        <div className="text-left">
          <p className="font-display text-[13px] font-bold leading-none tracking-[0.14em] text-ivory xl:text-[15px]">REELHOUSE</p>
          <p className="mt-1.5 font-display text-[7px] font-medium uppercase tracking-[0.18em] text-ivory/35 xl:text-[8px]">Private screening</p>
        </div>
      </header>

      <div className="absolute right-7 top-6 z-10 flex items-center gap-2.5 xl:right-12 xl:top-11 xl:gap-3">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-volt" />
        <span className="font-display text-[8.5px] font-medium uppercase tracking-[0.12em] text-ivory/35 xl:text-[10px]">
          {error ? 'Signal interrupted' : 'Opening the curtain'}
        </span>
      </div>

      <main className="relative z-10 w-full max-w-[760px]">
        {error ? (
          <div className="mx-auto max-w-xl rounded-[24px] border border-white/[0.09] bg-night-900/88 p-6 shadow-[0_40px_100px_-30px_rgba(0,0,0,0.95)] xl:rounded-[32px] xl:p-10">
            <span className="mx-auto mb-4 grid h-11 w-11 place-items-center rounded-[15px] border border-signal/25 bg-signal/[0.07] text-signal xl:mb-6 xl:h-16 xl:w-16 xl:rounded-[20px]">
              <AlertTriangle className="h-4 w-4 xl:h-6 xl:w-6" strokeWidth={1.8} />
            </span>
            <p className="tv-kicker text-signal">Projection interrupted</p>
            <h1 className="tv-editorial mt-2 text-[34px] leading-[0.92] text-ivory xl:mt-3 xl:text-[50px]">The reel slipped.</h1>
            <p className="mx-auto mt-2.5 max-w-md text-[11.5px] leading-relaxed text-ivory/48 xl:mt-4 xl:text-[14px] xl:text-ivory/52">{error}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2.5 xl:mt-7 xl:gap-3">
              <button
                type="button"
                data-tv-focus
                data-tv-autofocus
                data-focus-key="native-player-retry"
                onClick={() => setAttempt((value) => value + 1)}
                className={tvFocus(
                  'inline-flex h-10 items-center gap-2 rounded-full bg-volt px-5 font-display text-[12px] font-semibold text-night-950 hover:bg-volt-300 xl:h-12 xl:gap-2.5 xl:px-6 xl:text-[14px]',
                )}
              >
                <RotateCcw className="h-3.5 w-3.5 xl:h-4 xl:w-4" />
                Try this source again
              </button>
              <button
                type="button"
                data-tv-focus
                data-focus-key="native-player-back"
                onClick={() => callbacks.current.onClose()}
                className={tvFocus(
                  'inline-flex h-10 items-center gap-2 rounded-full border border-white/12 bg-white/[0.03] px-5 font-display text-[12px] font-semibold text-ivory hover:border-white/25 hover:bg-white/[0.06] xl:h-12 xl:gap-2.5 xl:px-6 xl:text-[14px]',
                )}
              >
                <ArrowLeft className="h-3.5 w-3.5 text-volt xl:h-4 xl:w-4" />
                Back to title
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="relative mx-auto mb-5 aspect-video w-[370px] overflow-hidden rounded-[22px] border border-white/10 bg-[linear-gradient(145deg,#241920_0%,#0C090B_58%,#1A1318_100%)] shadow-[0_32px_80px_-28px_rgba(0,0,0,0.95)] xl:mb-8 xl:w-[560px] xl:rounded-[30px]">
              <div className="tv-grid absolute inset-0 opacity-80" />
              <div className="tv-scanline pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-40" />
              <div className="absolute left-4 top-4 flex items-center gap-2 xl:left-6 xl:top-6">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-volt" />
                <span className="font-display text-[8px] font-medium uppercase tracking-[0.14em] text-ivory/48 xl:text-[9px]">Preparing video</span>
              </div>
              <div className="absolute right-4 top-4 font-display text-[8px] font-medium uppercase tracking-[0.14em] text-volt/70 xl:right-6 xl:top-6 xl:text-[9px]">
                Private screening
              </div>
              <div className="absolute inset-0 grid place-items-center">
                <span className="relative grid h-16 w-16 place-items-center rounded-full border border-volt/25 bg-volt/[0.08] text-volt shadow-[0_0_50px_-14px_rgba(215,183,122,0.7)] xl:h-24 xl:w-24">
                  <span className="absolute -inset-3 animate-ping rounded-full border border-volt/10 xl:-inset-4" />
                  <Clapperboard className="h-5 w-5 xl:h-8 xl:w-8" strokeWidth={1.5} />
                </span>
              </div>
              <div className="absolute inset-x-0 bottom-4 flex items-end justify-center gap-1 xl:bottom-7 xl:gap-1.5">
                {[6, 11, 8, 15, 10, 14, 7, 10, 5, 9].map((height, barIndex) => (
                  <span
                    key={barIndex}
                    className="w-1 animate-pulse rounded-full bg-volt/70 xl:w-1.5"
                    style={{ height: `${height}px`, animationDelay: `${barIndex * 110}ms` }}
                  />
                ))}
              </div>
            </div>

            <p className="tv-kicker text-volt">Preparing video</p>
            <h1 className="tv-editorial mt-2 line-clamp-2 text-[36px] leading-[0.92] text-ivory xl:mt-3 xl:text-[58px] xl:leading-[0.9]">
              {props.title ?? 'Your feature'} <span className="italic text-volt/90">is up next.</span>
            </h1>
            <p className="mx-auto mt-2.5 flex max-w-[450px] items-center justify-center gap-2 text-[11px] leading-relaxed text-ivory/42 xl:mt-4 xl:max-w-[520px] xl:gap-2.5 xl:text-[13px] xl:text-ivory/45">
              <Play className="h-3 w-3 shrink-0 text-volt xl:h-3.5 xl:w-3.5" fill="currentColor" />
              Handing the picture to the big screen, with English audio first.
            </p>
            <div className="mx-auto mt-4 h-1 w-[230px] overflow-hidden rounded-full bg-white/10 xl:mt-7 xl:w-[280px]">
              <span className="tv-loader-bar block h-full w-1/4 rounded-full bg-gradient-to-r from-signal via-volt to-ivory" />
            </div>
          </>
        )}
      </main>

      <footer className="absolute inset-x-7 bottom-5 z-10 flex items-center justify-between font-display text-[7.5px] font-medium uppercase tracking-[0.13em] text-ivory/24 xl:inset-x-12 xl:bottom-8 xl:text-[9px] xl:tracking-[0.16em]">
        <span>Reelhouse private screening</span>
        <span>Fastest source · English audio preferred</span>
      </footer>
    </div>
  );
}
