'use client';

/**
 * The player.
 *
 * One opaque surface, one control bar, no native chrome. The bar owns the
 * video: the native controls are disabled in globals.css and every interaction
 * below is built here — play, skip, volume, scrubber, quality, audio,
 * subtitles and speed, plus a keyboard map that works whether or not the
 * player has focus. A television's remote is the primary input, so the bar
 * goes idle on its own and Enter pauses, whatever focus square it stands on.
 *
 * Subtitles are fetched, shifted and re-served from a blob URL. That is what
 * makes the offset control possible: a browser cannot move its own cues, but
 * it can absolutely play a file whose timestamps were rewritten before it
 * arrived.
 *
 * Everything solid. There is no frosted glass anywhere in this app — depth
 * comes from the scrim over the video and from opaque panels with real
 * borders.
 */

import * as React from 'react';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Captions,
  Gauge,
  Maximize,
  Minimize,
  RectangleHorizontal,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { englishIndex } from '@/lib/audio-language';
import { Scrubber, type Chapter } from '@/components/player/Scrubber';
import { useHls, type AudioTrackInfo, type QualityLevel } from '@/components/player/useHls';
import { shiftVtt } from '@/components/player/vtt';
import { cn, formatRemaining, formatTime } from '@/lib/utils';
import { getPrefs, setPref, type PlayerPrefs } from '@/lib/store';
import type { SubtitleTrack } from '@/lib/types';

const IDLE_HIDE_MS = 3_000;
const STALL_GRACE_MS = 800;
const SKIP_SECONDS = 10;

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

type MenuName = 'quality' | 'audio' | 'subtitles' | 'speed' | null;

/** The fallback stage shape, before a source reports its own dimensions. */
const STAGE_DEFAULT = '2.4 / 1';

export interface VideoPlayerProps {
  readonly src: string;
  readonly kind: 'hls' | 'mp4';
  readonly poster?: string | null;
  readonly title?: string;
  readonly subtitle?: string;
  readonly subtitles?: readonly SubtitleTrack[];
  readonly autoPlay?: boolean;
  /** Where playback begins (a resume point). */
  readonly startAt?: number;
  readonly preferredQuality?: string;
  readonly playbackRate?: number;
  readonly chapters?: readonly Chapter[];
  readonly intro?: { readonly start: number; readonly end: number } | null;
  readonly outro?: { readonly start: number; readonly end: number } | null;
  readonly skipIntro?: boolean;
  readonly skipOutro?: boolean;
  readonly theater?: boolean;
  /**
   * Crops the picture to fill its surface edge to edge, whatever the window's
   * aspect. The TV app asks for this: a television shows the video whole,
   * never framed by the app.
   */
  readonly forceFill?: boolean;
  readonly nextLabel?: string | null;
  readonly onToggleTheater?: () => void;
  /** Throttled progress — every few seconds, and on pause and on unmount. */
  readonly onProgress?: (time: number, duration: number) => void;
  readonly onTimeUpdate?: (time: number) => void;
  readonly onDuration?: (duration: number) => void;
  readonly onEnded?: (time: number, duration: number) => void;
  readonly onNext?: () => void;
  /** A persistent ancestor keeps fullscreen alive while episodes change. */
  readonly fullscreenTarget?: React.RefObject<HTMLElement | null>;
  readonly onFatalError?: (message: string) => void;
  readonly className?: string;
}

export function VideoPlayer({
  src,
  kind,
  poster,
  title,
  subtitle,
  subtitles: suppliedSubtitles,
  autoPlay = false,
  startAt = 0,
  preferredQuality = 'auto',
  playbackRate = 1,
  chapters,
  intro,
  outro,
  skipIntro = false,
  skipOutro = false,
  theater = false,
  forceFill = false,
  nextLabel,
  onToggleTheater,
  onProgress,
  onTimeUpdate,
  onDuration,
  onEnded,
  onNext,
  fullscreenTarget,
  onFatalError,
  className,
}: VideoPlayerProps) {
  const subtitles = React.useMemo(() => {
    const tracks = [...(suppliedSubtitles ?? [])];
    const english = englishIndex(tracks);
    if (english > 0) tracks.unshift(...tracks.splice(english, 1));
    return tracks;
  }, [suppliedSubtitles]);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const idleTimerRef = React.useRef<number | null>(null);
  const stallTimerRef = React.useRef<number | null>(null);
  const progressTimerRef = React.useRef<number | null>(null);
  const seekedRef = React.useRef(false);

  const [status, setStatus] = React.useState<'loading' | 'playing' | 'paused' | 'ended' | 'error'>('loading');
  const [error, setError] = React.useState<string | null>(null);
  const [duration, setDuration] = React.useState(0);
  /** The picture's own aspect, once a source reports it. */
  const [aspect, setAspect] = React.useState<string | undefined>(undefined);
  const [fit, setFit] = React.useState<'contain' | 'cover'>(() => getPrefs().fit ?? 'contain');
  const [currentTime, setCurrentTime] = React.useState(0);
  const [buffered, setBuffered] = React.useState(0);
  const [volume, setVolume] = React.useState(1);
  const [muted, setMuted] = React.useState(false);
  const [rate, setRate] = React.useState(playbackRate);
  const [menu, setMenu] = React.useState<MenuName>(null);
  const [controlsVisible, setControlsVisible] = React.useState(true);
  const [barFocused, setBarFocused] = React.useState(false);
  const [fullscreen, setFullscreen] = React.useState(false);
  const [showRemaining, setShowRemaining] = React.useState(false);
  const [seekFlash, setSeekFlash] = React.useState<-1 | 1 | null>(null);
  const [subtitleIndex, setSubtitleIndex] = React.useState(-1);
  const [subtitleOffset, setSubtitleOffset] = React.useState(0);
  const [subtitleSize, setSubtitleSize] = React.useState<PlayerPrefs['subtitleSize']>('medium');
  const [subtitleBlob, setSubtitleBlob] = React.useState<string | null>(null);
  const [resumeToast, setResumeToast] = React.useState(false);

  const engine = useHls({
    src,
    kind,
    autoPlay,
    preferredQuality,
    onFatal: (message) => {
      setError(message);
      setStatus('error');
      fatalRef.current?.(message);
    },
  });

  // Fatal engine errors land here as a message.
  const fatalRef = React.useRef(onFatalError);
  React.useEffect(() => {
    fatalRef.current = onFatalError;
  }, [onFatalError]);

  /* ---------------------------------------------------------------- */
  /* Boot                                                              */
  /* ---------------------------------------------------------------- */

  React.useEffect(() => {
    const preference = getPrefs();
    setVolume(preference.volume);
    setMuted(preference.muted);
    setRate(preference.playbackRate);
    setSubtitleSize(preference.subtitleSize);
    if (preference.subtitleLanguage) {
      setSubtitleIndex(englishIndex(subtitles ?? []));
    }
    // Only the first mount reads preferences; the player then owns them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    seekedRef.current = false;
    setStatus('loading');
    setError(null);
    setResumeToast(false);
  }, [src]);

  /* ---------------------------------------------------------------- */
  /* Progress                                                          */
  /* ---------------------------------------------------------------- */

  const onProgressRef = React.useRef(onProgress);
  React.useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  React.useEffect(() => {
    progressTimerRef.current = window.setInterval(() => {
      const video = engine.videoRef.current;
      if (!video || video.paused) return;
      onProgressRef.current?.(video.currentTime, video.duration || 0);
    }, 5_000);
    const flush = () => {
      const video = engine.videoRef.current;
      // The ended callback writes a completion marker. A final unmount flush
      // must not replace it with an ordinary in-progress point.
      if (!video || video.ended) return;
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;
      onProgressRef.current?.(video.currentTime, video.duration);
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      if (progressTimerRef.current !== null) window.clearInterval(progressTimerRef.current);
      flush();
      window.removeEventListener('beforeunload', flush);
    };
  }, [engine.videoRef, src]);

  /* ---------------------------------------------------------------- */
  /* Volume                                                            */
  /* ---------------------------------------------------------------- */

  const applyVolume = React.useCallback((nextVolume: number, nextMuted: boolean) => {
    setVolume(nextVolume);
    setMuted(nextMuted);
    const video = engine.videoRef.current;
    if (video) {
      video.volume = nextVolume;
      video.muted = nextMuted;
    }
    setPref('volume', nextVolume);
    setPref('muted', nextMuted);
  }, [engine.videoRef]);

  /* ---------------------------------------------------------------- */
  /* Seeking                                                           */
  /* ---------------------------------------------------------------- */

  const seek = React.useCallback((time: number) => {
    const video = engine.videoRef.current;
    if (!video) return;
    const target = Math.min(duration || Number.MAX_SAFE_INTEGER, Math.max(0, time));
    video.currentTime = target;
    setCurrentTime(target);
  }, [duration, engine.videoRef]);

  const skip = React.useCallback(
    (direction: -1 | 1) => {
      seek(currentTime + direction * SKIP_SECONDS);
      setSeekFlash(direction);
      window.setTimeout(() => setSeekFlash(null), 480);
    },
    [currentTime, seek],
  );

  /* ---------------------------------------------------------------- */
  /* Controls visibility                                               */
  /* ---------------------------------------------------------------- */

  const clearIdleTimer = React.useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const armIdleTimer = React.useCallback(() => {
    clearIdleTimer();
    // The bar goes away on every surface — a television remote and a mouse
    // alike. Hiding it is what makes it television-friendly, not the other
    // way around; a surface without a fine pointer simply has more clicks
    // that are not on the bar.
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null;
      setControlsVisible(false);
    }, IDLE_HIDE_MS);
  }, [clearIdleTimer]);

  const wakeControls = React.useCallback(() => {
    setControlsVisible(true);
    armIdleTimer();
  }, [armIdleTimer]);

  const running = status === 'playing';
  const controlsPinned =
    !running || menu !== null || barFocused || subtitleOffset !== 0;

  React.useEffect(() => {
    if (controlsPinned) {
      clearIdleTimer();
      setControlsVisible(true);
      return;
    }
    armIdleTimer();
    return clearIdleTimer;
  }, [controlsPinned, armIdleTimer, clearIdleTimer]);

  React.useEffect(
    () => () => {
      clearIdleTimer();
      if (stallTimerRef.current !== null) window.clearTimeout(stallTimerRef.current);
    },
    [clearIdleTimer],
  );

  React.useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    onChange();
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Subtitles                                                         */
  /* ---------------------------------------------------------------- */

  const activeSubtitle = subtitleIndex >= 0 ? (subtitles ?? [])[subtitleIndex] : undefined;

  React.useEffect(() => {
    let cancelled = false;
    if (!activeSubtitle) {
      setSubtitleBlob(null);
      return;
    }
    void (async () => {
      try {
        const response = await fetch(activeSubtitle.url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        if (cancelled) return;
        const shifted = shiftVtt(text, subtitleOffset);
        const blob = new Blob([shifted], { type: 'text/vtt' });
        setSubtitleBlob((previous) => {
          if (previous) URL.revokeObjectURL(previous);
          return URL.createObjectURL(blob);
        });
      } catch {
        if (!cancelled) setSubtitleBlob(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSubtitle, subtitleOffset]);

  React.useEffect(
    () => () => {
      setSubtitleBlob((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return null;
      });
    },
    [],
  );

  // The <track> element needs its mode flipped once the browser loads it.
  const trackRef = React.useRef<HTMLTrackElement | null>(null);
  React.useEffect(() => {
    const element = trackRef.current;
    if (!element) return;
    const track = element.track;
    if (!track) return;
    track.mode = subtitleBlob ? 'showing' : 'disabled';
  }, [subtitleBlob]);

  /* ---------------------------------------------------------------- */
  /* Playback rate                                                     */
  /* ---------------------------------------------------------------- */

  React.useEffect(() => {
    const video = engine.videoRef.current;
    if (video) video.playbackRate = rate;
  }, [engine.videoRef, rate, src]);

  /* ---------------------------------------------------------------- */
  /* Keyboard                                                          */
  /* ---------------------------------------------------------------- */

  const togglePlay = React.useCallback(() => {
    const video = engine.videoRef.current;
    if (!video) return;
    if (video.paused) void video.play();
    else video.pause();
  }, [engine.videoRef]);

  const toggleFullscreen = React.useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    const target = fullscreenTarget?.current ?? containerRef.current;
    void target?.requestFullscreen();
  }, [fullscreenTarget]);

  const togglePip = React.useCallback(async () => {
    const video = engine.videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      // PiP is unavailable — silently nothing.
    }
  }, [engine.videoRef]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const video = engine.videoRef.current;
      if (!video) return;

      // A television's remote answers Enter for the focused thing, and the
      // player is that thing while the picture fills the screen — the key
      // the viewer presses most has to pause, whatever focus square it
      // happens to be standing on.
      if (event.key === 'Enter') {
        event.preventDefault();
        togglePlay();
        return;
      }

      // Any remote key wakes the bar, the way a mouse move does.
      wakeControls();

      switch (event.key) {
        case ' ':
        case 'k':
          event.preventDefault();
          togglePlay();
          break;
        case 'j':
          event.preventDefault();
          skip(-1);
          break;
        case 'l':
          event.preventDefault();
          skip(1);
          break;
        case 'ArrowLeft':
          event.preventDefault();
          skip(-1);
          break;
        case 'ArrowRight':
          event.preventDefault();
          skip(1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          applyVolume(Math.min(1, volume + 0.05), false);
          break;
        case 'ArrowDown':
          event.preventDefault();
          applyVolume(Math.max(0, volume - 0.05), volume === 0);
          break;
        case 'm':
          applyVolume(volume, !muted);
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 't':
          onToggleTheater?.();
          break;
        case 'z': {
          // Toggle picture fill: contained (letterboxed to the stage) or
          // cropping to fill it edge to edge.
          const next = fit === 'cover' ? 'contain' : 'cover';
          setFit(next);
          setPref('fit', next);
          break;
        }
        case 'p':
          void togglePip();
          break;
        case 'c': {
          const total = (subtitles ?? []).length;
          if (total === 0) break;
          setSubtitleIndex((index) => (index + 1 >= total ? -1 : index + 1));
          break;
        }
        case 'Escape':
          if (menu) setMenu(null);
          break;
        default:
          if (/^[0-9]$/.test(event.key) && duration > 0) {
            event.preventDefault();
            seek((Number(event.key) / 10) * duration);
          }
          break;
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [
    applyVolume,
    duration,
    engine.videoRef,
    menu,
    muted,
    onToggleTheater,
    seek,
    skip,
    subtitles,
    togglePip,
    togglePlay,
    toggleFullscreen,
    volume,
    wakeControls,
  ]);

  /* ---------------------------------------------------------------- */
  /* Auto skip                                                         */
  /* ---------------------------------------------------------------- */

  React.useEffect(() => {
    if (!skipIntro || !intro) return;
    if (currentTime >= intro.start && currentTime < intro.end) {
      seek(intro.end);
    }
  }, [currentTime, intro, seek, skipIntro]);

  React.useEffect(() => {
    if (!skipOutro || !outro) return;
    if (currentTime >= outro.start && currentTime < outro.end) {
      seek(outro.end);
    }
  }, [currentTime, outro, seek, skipOutro]);

  /* ---------------------------------------------------------------- */
  /* Video element handlers                                            */
  /* ---------------------------------------------------------------- */

  const noteStall = React.useCallback(() => {
    if (stallTimerRef.current !== null) return;
    stallTimerRef.current = window.setTimeout(() => {
      stallTimerRef.current = null;
      setStatus((value) => (value === 'error' ? value : 'loading'));
    }, STALL_GRACE_MS);
  }, []);

  const clearStall = React.useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const onLoadedMetadata = React.useCallback(
    (event: React.SyntheticEvent<HTMLVideoElement>) => {
      const video = event.currentTarget;
      const total = Number.isFinite(video.duration) ? video.duration : 0;
      setDuration(total);
      onDuration?.(total);
      video.playbackRate = rate;
      // The stage takes the picture's own shape: a widescreen film inside a
      // fixed 16:9 box is what produces black bars on all four sides, and no
      // amount of object-fit fixes a box that was never the video's aspect.
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setAspect(`${video.videoWidth} / ${video.videoHeight}`);
      }
      if (!seekedRef.current && startAt > 0 && startAt < total - 15) {
        video.currentTime = startAt;
        seekedRef.current = true;
        setResumeToast(true);
      }
    },
    [onDuration, rate, startAt],
  );

  // A master playlist's variant switch can change the rendered dimensions;
  // keep the stage honest while it happens.
  const onVideoResize = React.useCallback((event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      setAspect(`${video.videoWidth} / ${video.videoHeight}`);
    }
  }, []);

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const timeLabel = showRemaining
    ? formatRemaining(currentTime, duration)
    : formatTime(currentTime);

  return (
    <div
      ref={containerRef}
      // The stage takes the picture's own shape — a scope film's 2.4:1, a
      // show's 16:9 — so the video fills the container exactly and nothing
      // adds bars of its own. In fullscreen the stage *is* the screen: the
      // aspect box would letterbox the fullscreen element inside the display,
      // and the picture covers the whole screen by cropping instead.
      style={{ aspectRatio: fullscreen ? undefined : (aspect ?? STAGE_DEFAULT) }}
      className={cn('group/player relative h-full w-full overflow-hidden bg-black', className)}
      onMouseEnter={wakeControls}
      onMouseMove={wakeControls}
      onMouseDown={wakeControls}
      onTouchStart={wakeControls}
      onWheel={wakeControls}
      onMouseLeave={() => {
        if (barFocused) return;
        setControlsVisible(false);
      }}
    >
      {/* Cue sizing: a plain stylesheet, because ::cue cannot read a
          custom property from a parent element. */}
      <style
        dangerouslySetInnerHTML={{
          __html: `.reelhouse-player video::cue { font-size: ${
            subtitleSize === 'small' ? '16px' : subtitleSize === 'large' ? '32px' : '24px'
          }; }`,
        }}
      />

      <video
        ref={engine.videoRef}
        poster={poster ?? undefined}
        playsInline
        preload="metadata"
        autoPlay={kind === 'hls' && autoPlay}
        // Fullscreen always covers the whole screen — that is what fullscreen is
        // for. The manual fill choice only shapes the windowed stage.
        className={cn(
          'reelhouse-player h-full w-full bg-black',
          (fullscreen || forceFill || fit === 'cover') ? 'object-cover' : 'object-contain',
        )}
        onClick={togglePlay}
        onLoadedMetadata={onLoadedMetadata}
        onResize={onVideoResize}
        onTimeUpdate={(event) => {
          const video = event.currentTarget;
          setCurrentTime(video.currentTime);
          onTimeUpdate?.(video.currentTime);
          const ranges = video.buffered;
          if (ranges.length > 0) {
            setBuffered(Math.max(0, ranges.end(ranges.length - 1) - video.currentTime));
          }
        }}
        onDurationChange={(event) => {
          const total = event.currentTarget.duration;
          if (Number.isFinite(total)) {
            setDuration(total);
            onDuration?.(total);
          }
        }}
        onPlay={() => {
          clearStall();
          setStatus('playing');
        }}
        onPlaying={() => {
          clearStall();
          setStatus('playing');
        }}
        onPause={() => {
          clearStall();
          setStatus('paused');
        }}
        onEnded={(event) => {
          const video = event.currentTarget;
          setStatus('ended');
          onEnded?.(video.currentTime, video.duration);
        }}
        onWaiting={noteStall}
        onCanPlay={clearStall}
        onError={() => {
          const message = 'The video could not be loaded.';
          setError(message);
          setStatus('error');
          fatalRef.current?.(message);
        }}
      >
        {subtitleBlob && activeSubtitle ? (
          <track
            ref={trackRef}
            kind="subtitles"
            src={subtitleBlob}
            srcLang={activeSubtitle.language}
            label={activeSubtitle.label}
            default
          />
        ) : null}
      </video>

      {/* The seek flash: a brief, central confirmation of a skip. */}
      {seekFlash !== null ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <span
            key={seekFlash === -1 ? 'back' : 'forward'}
            className={cn(
              'flex items-center gap-2 rounded-md border border-edge bg-void-900 px-4 py-2.5 text-sm font-semibold text-ink-100 shadow-menu',
              'animate-scale-in',
            )}
          >
            {seekFlash === -1 ? (
              <ArrowLeftToLine className="h-4 w-4 text-gold" />
            ) : (
              <ArrowRightToLine className="h-4 w-4 text-gold" />
            )}
            {SKIP_SECONDS}s
          </span>
        </div>
      ) : null}

      {status === 'loading' ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="flex flex-col items-center gap-3 rounded-lg border border-edge bg-void-950 px-6 py-5">
            <span className="relative grid h-8 w-8 place-items-center">
              <span className="absolute inset-0 animate-pulse-ring rounded-full border border-gold/60" />
              <span className="h-2 w-2 animate-pulse rounded-full bg-gold" />
            </span>
            <p className="eyebrow">Loading</p>
          </div>
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="absolute inset-0 grid place-items-center bg-void-950 px-6 text-center">
          <div className="space-y-4">
            <p className="text-sm text-flare">{error ?? 'Playback failed'}</p>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStatus('loading');
                engine.reload();
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-edge bg-void-800 px-4 py-2 text-xs font-medium text-ink-100 transition hover:border-edge-hi hover:bg-void-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        </div>
      ) : null}

      {status === 'ended' && nextLabel ? (
        <div className="absolute inset-0 grid place-items-center bg-void-950/95 px-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <p className="eyebrow">Up next</p>
            <p className="max-w-md text-lg font-semibold text-ink-50">{nextLabel}</p>
            <button
              type="button"
              onClick={() => onNext?.()}
              className="inline-flex items-center gap-2 rounded-lg bg-gold px-5 py-2.5 text-sm font-semibold text-void transition hover:bg-gold-600"
            >
              <SkipForward className="h-4 w-4" />
              Play now
            </button>
          </div>
        </div>
      ) : null}

      {status === 'paused' && !menu ? (
        <button
          type="button"
          onClick={togglePlay}
          className="absolute inset-0 z-10 grid place-items-center"
          aria-label="Play"
        >
          <span className="grid h-16 w-16 place-items-center rounded-lg border border-gold bg-gold text-void shadow-glow transition-transform duration-200 hover:scale-105">
            <Play className="h-6 w-6 translate-x-0.5" fill="currentColor" />
          </span>
        </button>
      ) : null}

      {resumeToast ? (
        <div className="absolute left-4 top-4 z-20 flex items-center gap-3 rounded-lg border border-edge bg-void-900 px-4 py-3 shadow-menu animate-fade-up">
          <p className="text-xs text-ink-200">
            Resumed at <span className="font-mono text-ink-50">{formatTime(startAt)}</span>
          </p>
          <button
            type="button"
            onClick={() => {
              seek(0);
              setResumeToast(false);
            }}
            className="rounded-md border border-edge px-2.5 py-1 text-[11px] text-ink-300 transition hover:border-edge-hi hover:text-ink-50"
          >
            Start over
          </button>
          <button
            type="button"
            onClick={() => setResumeToast(false)}
            className="grid h-6 w-6 place-items-center rounded-md text-ink-400 transition hover:bg-void-700 hover:text-ink-100"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------- */}
      {/* Control bar                                                 */}
      {/* ---------------------------------------------------------- */}
      <div
        className={cn(
          'absolute inset-x-0 bottom-0 z-20 transition-all duration-300 ease-out-expo',
          controlsVisible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
        )}
        onFocus={(event) => {
          const previous = event.relatedTarget as Node | null;
          if (previous && event.currentTarget.contains(previous)) return;
          setBarFocused(true);
        }}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          if (next && event.currentTarget.contains(next)) return;
          setBarFocused(false);
        }}
      >
        {/* The scrim: a gradient, not frosted glass. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-void-950 via-void-950/85 to-transparent" />

        <div className="relative px-4 pb-3 pt-2">
          <Scrubber
            duration={duration}
            currentTime={currentTime}
            buffered={buffered}
            chapters={chapters}
            onSeek={seek}
            disabled={duration <= 0}
          />

          <div className="mt-1.5 flex items-center gap-1">
            <IconButton
              label={status === 'playing' ? 'Pause' : 'Play'}
              onClick={togglePlay}
            >
              {status === 'playing' ? (
                <Pause className="h-4.5 w-4.5" fill="currentColor" />
              ) : (
                <Play className="h-4.5 w-4.5" fill="currentColor" />
              )}
            </IconButton>

            <IconButton label="Back 10 seconds" onClick={() => skip(-1)}>
              <ArrowLeftToLine className="h-4 w-4" />
            </IconButton>

            <IconButton label="Forward 10 seconds" onClick={() => skip(1)}>
              <ArrowRightToLine className="h-4 w-4" />
            </IconButton>

            <div className="group/vol flex items-center">
              <IconButton
                label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                onClick={() => applyVolume(volume, !muted)}
              >
                {muted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : volume < 0.5 ? (
                  <Volume1 className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </IconButton>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  applyVolume(value, value === 0);
                }}
                className="h-1 w-0 cursor-pointer accent-gold opacity-0 transition-all duration-300 group-hover/vol:w-20 group-hover/vol:opacity-100"
                aria-label="Volume"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowRemaining((value) => !value)}
              className="ml-2 rounded px-1 font-mono text-[12px] tabular-nums text-ink-200 transition hover:text-ink-50"
              title={showRemaining ? 'Show elapsed' : 'Show remaining'}
            >
              {timeLabel}
              {!showRemaining && duration > 0 ? (
                <span className="text-ink-500"> / {formatTime(duration)}</span>
              ) : null}
            </button>

            {title && (!onToggleTheater || fullscreen || theater) ? (
              <div className="ml-3 hidden min-w-0 flex-col sm:flex">
                <span className="truncate text-[11px] font-semibold text-ink-100">{title}</span>
                {subtitle ? (
                  <span className="truncate text-[10px] text-ink-400">{subtitle}</span>
                ) : null}
              </div>
            ) : null}

            <div className="ml-auto flex items-center gap-1">
              {nextLabel ? (
                <button
                  type="button"
                  onClick={() => onNext?.()}
                  className="mr-1 hidden items-center gap-1.5 rounded-md border border-edge bg-void-800 px-2.5 py-1.5 text-[11px] text-ink-200 transition hover:border-edge-hi hover:text-ink-50 md:inline-flex"
                >
                  <SkipForward className="h-3 w-3" />
                  Next
                </button>
              ) : null}

              {(subtitles ?? []).length > 0 ? (
                <div className="relative">
                  <IconButton
                    label="Subtitles"
                    active={subtitleIndex >= 0}
                    onClick={() => setMenu((value) => (value === 'subtitles' ? null : 'subtitles'))}
                  >
                    <Captions className="h-4 w-4" />
                  </IconButton>
                  {menu === 'subtitles' ? (
                    <MenuPanel title="Subtitles" onClose={() => setMenu(null)}>
                      <MenuItem
                        active={subtitleIndex === -1}
                        label="Off"
                        onClick={() => setSubtitleIndex(-1)}
                      />
                      {(subtitles ?? []).map((track, index) => (
                        <MenuItem
                          key={track.id}
                          active={subtitleIndex === index}
                          label={track.label}
                          hint={track.language}
                          onClick={() => setSubtitleIndex(index)}
                        />
                      ))}
                      {subtitleIndex >= 0 ? (
                        <>
                          <div className="my-1 h-px bg-edge" />
                          <div className="flex items-center justify-between px-2.5 py-1.5">
                            <span className="text-[11px] text-ink-400">Offset</span>
                            <div className="flex items-center gap-1">
                              <OffsetButton
                                label="-0.5s"
                                onClick={() => setSubtitleOffset((value) => Math.max(-30, value - 0.5))}
                              />
                              <span className="w-12 text-center font-mono text-[11px] tabular-nums text-ink-100">
                                {subtitleOffset > 0 ? '+' : ''}
                                {subtitleOffset.toFixed(1)}s
                              </span>
                              <OffsetButton
                                label="+0.5s"
                                onClick={() => setSubtitleOffset((value) => Math.min(30, value + 0.5))}
                              />
                            </div>
                          </div>
                          <div className="flex items-center justify-between px-2.5 py-1.5">
                            <span className="text-[11px] text-ink-400">Size</span>
                            <div className="flex items-center gap-1">
                              {(['small', 'medium', 'large'] as const).map((size) => (
                                <OffsetButton
                                  key={size}
                                  label={(size[0] ?? size).toUpperCase()}
                                  active={subtitleSize === size}
                                  onClick={() => {
                                    setSubtitleSize(size);
                                    setPref('subtitleSize', size);
                                  }}
                                />
                              ))}
                            </div>
                          </div>
                        </>
                      ) : null}
                    </MenuPanel>
                  ) : null}
                </div>
              ) : null}

              {engine.audioTracks.length > 1 ? (
                <div className="relative">
                  <IconButton
                    label="Audio"
                    onClick={() => setMenu((value) => (value === 'audio' ? null : 'audio'))}
                  >
                    <Volume2 className="h-4 w-4" />
                  </IconButton>
                  {menu === 'audio' ? (
                    <MenuPanel title="Audio" onClose={() => setMenu(null)}>
                      {engine.audioTracks.map((track: AudioTrackInfo) => (
                        <MenuItem
                          key={track.id}
                          active={engine.audioTrackIndex === track.index}
                          label={track.label}
                          hint={track.language}
                          onClick={() => engine.setAudioTrack(track.index)}
                        />
                      ))}
                    </MenuPanel>
                  ) : null}
                </div>
              ) : null}

              {engine.levels.length > 0 ? (
                <div className="relative">
                  <IconButton
                    label="Quality"
                    active={engine.levelIndex !== -1}
                    onClick={() => setMenu((value) => (value === 'quality' ? null : 'quality'))}
                  >
                    <Settings2 className="h-4 w-4" />
                  </IconButton>
                  {menu === 'quality' ? (
                    <MenuPanel title="Quality" onClose={() => setMenu(null)}>
                      <MenuItem
                        active={engine.levelIndex === -1}
                        label="Auto"
                        hint="adaptive"
                        onClick={() => engine.setLevel(-1)}
                      />
                      {engine.levels.map((level: QualityLevel) => (
                        <MenuItem
                          key={level.index}
                          active={engine.levelIndex === level.index}
                          label={level.label}
                          hint={`${Math.round(level.bitrate / 1000)} kbps`}
                          onClick={() => engine.setLevel(level.index)}
                        />
                      ))}
                    </MenuPanel>
                  ) : null}
                </div>
              ) : null}

              <div className="relative">
                <IconButton
                  label="Playback speed"
                  active={rate !== 1}
                  onClick={() => setMenu((value) => (value === 'speed' ? null : 'speed'))}
                >
                  <Gauge className="h-4 w-4" />
                </IconButton>
                {menu === 'speed' ? (
                  <MenuPanel title="Speed" onClose={() => setMenu(null)}>
                    {SPEEDS.map((speed) => (
                      <MenuItem
                        key={speed}
                        active={rate === speed}
                        label={speed === 1 ? 'Normal' : `${speed}×`}
                        onClick={() => {
                          setRate(speed);
                          setPref('playbackRate', speed);
                        }}
                      />
                    ))}
                  </MenuPanel>
                ) : null}
              </div>

              {onToggleTheater && !fullscreen && (
                <IconButton label={theater ? 'Exit theater mode' : 'Theater mode'} active={theater} onClick={onToggleTheater}>
                  <RectangleHorizontal className="h-[18px] w-[18px]" />
                </IconButton>
              )}
              {onToggleTheater && (
                <IconButton label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFullscreen}>
                  {fullscreen ? <Minimize className="h-[18px] w-[18px]" /> : <Maximize className="h-[18px] w-[18px]" />}
                </IconButton>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

function IconButton({
  label,
  onClick,
  active,
  className,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly active?: boolean;
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        'grid h-9 w-9 shrink-0 place-items-center rounded-md text-ink-200 transition-colors duration-200 hover:bg-void-700 hover:text-ink-50',
        active && 'text-gold',
        className,
      )}
    >
      {children}
    </button>
  );
}

function OffsetButton({
  label,
  onClick,
  active,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'rounded border border-edge px-1.5 py-0.5 text-[10px] text-ink-300 transition hover:border-edge-hi hover:text-ink-50',
        active && 'border-gold text-gold',
      )}
    >
      {label}
    </button>
  );
}

function MenuPanel({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="absolute bottom-11 right-0 z-30 w-52 animate-scale-in overflow-hidden rounded-lg border border-edge bg-void-900 shadow-menu">
      <div className="flex items-center justify-between border-b border-edge px-2.5 py-2">
        <span className="eyebrow">{title}</span>
        <button
          type="button"
          onClick={onClose}
          className="grid h-5 w-5 place-items-center rounded text-ink-400 transition hover:bg-void-700 hover:text-ink-100"
          aria-label="Close"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <div className="max-h-64 overflow-y-auto p-1">{children}</div>
    </div>
  );
}

function MenuItem({
  label,
  hint,
  active,
  onClick,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly active?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors',
        active ? 'bg-void-700 text-gold' : 'text-ink-300 hover:bg-void-800 hover:text-ink-50',
      )}
    >
      <span className="truncate">{label}</span>
      {hint ? <span className="shrink-0 font-mono text-[10px] text-ink-500">{hint}</span> : null}
    </button>
  );
}
