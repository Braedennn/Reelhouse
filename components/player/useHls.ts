'use client';

/**
 * The playback engine.
 *
 * Wraps hls.js (or the browser's own HLS support) and exposes everything the
 * control bar needs: the quality ladder, the audio tracks, the live flag, the
 * buffering state and a retry that walks an error ladder instead of giving
 * up on the first hiccup.
 *
 * The settings are tuned for on-demand video, not for a live feed: a large
 * forward buffer (a stall is far worse than a few seconds of extra memory),
 * a ninety-second back buffer so a quick back-step does not re-download, and
 * bandwidth estimation seeded generously so the first rendition chosen is a
 * sensible one rather than the lowest.
 */

import * as React from 'react';
import { englishIndex, foreignOnly } from '@/lib/audio-language';
import type HlsType from 'hls.js';
import { compareQualityLevels, qualityLabel, selectQualityLevel } from '@/lib/quality';

export interface QualityLevel {
  readonly index: number;
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  readonly label: string;
}

export interface AudioTrackInfo {
  readonly index: number;
  readonly id: number;
  readonly label: string;
  readonly language: string;
}

export interface UseHlsOptions {
  readonly src: string;
  readonly kind: 'hls' | 'mp4';
  readonly autoPlay: boolean;
  readonly preferredQuality: string;
  /** Called once the engine is ready to play. */
  readonly onReady?: () => void;
  /** A non-fatal complaint (logged, never surfaced). */
  readonly onError?: (message: string) => void;
  /** A fatal error the player should surface. */
  readonly onFatal?: (message: string) => void;
}

export interface PlaybackEngine {
  readonly videoRef: React.RefObject<HTMLVideoElement | null>;
  readonly levels: readonly QualityLevel[];
  readonly levelIndex: number;
  readonly setLevel: (index: number) => void;
  readonly audioTracks: readonly AudioTrackInfo[];
  readonly audioTrackIndex: number;
  readonly setAudioTrack: (index: number) => void;
  readonly isLive: boolean;
  readonly buffering: boolean;
  readonly ready: boolean;
  /** Restarts the stream from the top — used by the retry button. */
  readonly reload: () => void;
}

interface FileTrack {
  readonly language: string;
  readonly label: string;
  enabled: boolean;
}

function fileTracks(video: HTMLVideoElement): FileTrack[] | undefined {
  const list = (video as HTMLVideoElement & { audioTracks?: ArrayLike<FileTrack> }).audioTracks;
  return list && Array.from(list);
}

function selectFileTrack(tracks: FileTrack[], index: number) {
  if (!tracks[index]) return;
  tracks.forEach((track, i) => { track.enabled = i === index; });
}

const RECOVERIES = 3;
const STALL_FATAL_MS = 10_000;

export function useHls(options: UseHlsOptions): PlaybackEngine {
  const { src, kind } = options;

  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const hlsRef = React.useRef<HlsType | null>(null);
  const attemptRef = React.useRef(0);

  // The autoplay flag and the preferred quality are read at the moment the
  // stream starts, not watched. If they were dependencies, changing a
  // preference would tear the stream down and build it again — the picture
  // would jump back to the start for a setting the user never touched.
  const autoPlayRef = React.useRef(options.autoPlay);
  const preferredQualityRef = React.useRef(options.preferredQuality);
  React.useEffect(() => {
    autoPlayRef.current = options.autoPlay;
  }, [options.autoPlay]);
  React.useEffect(() => {
    preferredQualityRef.current = options.preferredQuality;
  }, [options.preferredQuality]);

  const [levels, setLevels] = React.useState<readonly QualityLevel[]>([]);
  const [levelIndex, setLevelIndex] = React.useState(-1);
  const [audioTracks, setAudioTracks] = React.useState<readonly AudioTrackInfo[]>([]);
  const [audioTrackIndex, setAudioTrackIndex] = React.useState(-1);
  const [isLive, setIsLive] = React.useState(false);
  const [buffering, setBuffering] = React.useState(false);
  const [ready, setReady] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  const onReadyRef = React.useRef(options.onReady);
  const onErrorRef = React.useRef(options.onError);
  const onFatalRef = React.useRef(options.onFatal);
  React.useEffect(() => {
    onReadyRef.current = options.onReady;
    onErrorRef.current = options.onError;
    onFatalRef.current = options.onFatal;
  }, [options.onReady, options.onError, options.onFatal]);

  React.useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let recoveries = 0;
    let watchId: number | null = null;

    setReady(false);
    setLevels([]);
    setLevelIndex(-1);
    setAudioTracks([]);
    setAudioTrackIndex(-1);
    setIsLive(false);

    const startFile = () => {
      if (cancelled) return;
      const tracks = fileTracks(video);
      if (tracks) {
        const preferred = englishIndex(tracks);
        if (foreignOnly(tracks) || !tracks.length) {
          video.pause();
          onFatalRef.current?.('No playable English audio on this server.');
          return;
        }
        if (preferred >= 0) selectFileTrack(tracks, preferred);
        setAudioTracks(tracks.map((track, index) => ({
          index, id: index, language: track.language || 'und',
          label: index === preferred ? 'English' : track.language?.toUpperCase() || track.label || `Audio ${index + 1}`,
        })));
        setAudioTrackIndex(tracks.findIndex(track => track.enabled));
      }
      setReady(true);
      onReadyRef.current?.();
      if (autoPlayRef.current) void video.play().catch(() => {});
    };

    const start = async () => {
      if (kind === 'mp4') {
        video.addEventListener('loadedmetadata', startFile, { once: true });
        video.src = src;
        return;
      }

      const module = await import('hls.js');
      if (cancelled) return;
      const Hls = module.default;

      // On Android the player is handed reelhouse:// URLs and every level of
      // the stream is pulled through the native HTTP plugin by the custom
      // loader — there is no server proxy to point at.
      let nativeLoaderConfig: Record<string, unknown> = {};
      if (src.startsWith('reelhouse://')) {
        try {
          const { nativeLoader } = await import('@/lib/android/hls-loader');
          nativeLoaderConfig = { loader: await nativeLoader() };
        } catch (error) {
          onErrorRef.current?.(
            error instanceof Error ? error.message : 'the native player could not be prepared',
          );
        }
      }

      if (!Hls.isSupported()) {
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = src;
          setReady(true);
          onReadyRef.current?.();
          return;
        }
        const message = 'This browser cannot decode HLS streams.';
        setBuffering(false);
        onErrorRef.current?.(message);
        onFatalRef.current?.(message);
        return;
      }

      const hls = new Hls({
        enableWorker: true,
        audioPreference: { lang: 'en' },
        ...(nativeLoaderConfig as object),
        lowLatencyMode: false,
        backBufferLength: 90,
        maxBufferLength: 60,
        maxMaxBufferLength: 120,
        maxBufferSize: 60 * 1000 * 1000,
        liveSyncDurationCount: 3,
        // Resolution is limited by measured bandwidth, not by the CSS size of
        // the stage (a windowed 1000px stage can still show a 1080p master).
        capLevelToPlayerSize: false,
        abrEwmaDefaultEstimate: 8_000_000,
        testBandwidth: false,
        // A stream cut into one-second fragments plays one second, then
        // waits for its next fragment to land: the picture hiccups on the
        // cadence even when the link is fast. Prefetching the next
        // fragment during playback keeps it ahead of the cadence — the
        // difference between a stream that plays and one that stutters.
        startFragPrefetch: true,
        // The rendition chosen at the start: the user's preference when it
        // exists, otherwise the bandwidth estimate's choice.
        startLevel: -1,
        startPosition: -1,
        progressive: false,
        // A request that fails once is worth another try — a transient CDN
        // hiccup otherwise ends the stream.
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 4,
        fragLoadingMaxRetry: 6,
      });
      hlsRef.current = hls;

      const fail = (message: string) => {
        if (cancelled) return;
        hls.destroy();
        hlsRef.current = null;
        setBuffering(false);
        onErrorRef.current?.(message);
        onFatalRef.current?.(message);
      };

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
        if (cancelled) return;
        const tracks = data.audioTracks.map((track, index) => ({
          index, id: track.id, label: track.name || track.lang || `Audio ${index + 1}`,
          language: track.lang || 'und',
        }));
        setAudioTracks(tracks);
        const preferred = englishIndex(tracks);
        if (preferred >= 0 && hls.audioTrack !== preferred) hls.audioTrack = preferred;
      });

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        if (cancelled) return;
        const found: QualityLevel[] = data.levels.map((level, index) => ({
          index,
          width: level.width,
          height: level.height,
          bitrate: level.bitrate,
          label: qualityLabel(level),
        }));
        found.sort(compareQualityLevels);
        setLevels(found);

        const wantedQuality = preferredQualityRef.current;
        const automatic = !wantedQuality || wantedQuality === 'auto';
        const chosen = selectQualityLevel(found, wantedQuality);
        if (chosen) {
          if (automatic) {
            // The initial estimate selects a high rung before this event;
            // leaving currentLevel untouched keeps ABR enabled after it.
            hls.nextAutoLevel = chosen.index;
            setLevelIndex(-1);
          } else {
            hls.currentLevel = chosen.index;
            setLevelIndex(chosen.index);
          }
        }

        setReady(true);
        onReadyRef.current?.();
        if (autoPlayRef.current) {
          void video.play().catch(() => {
            // A blocked autoplay is not an error — the user presses play.
          });
        }
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        if (cancelled) return;
        setLevelIndex(hls.autoLevelEnabled ? -1 : data.level);
      });

      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_event, data) => {
        if (cancelled) return;
        setAudioTrackIndex(data.id);
      });

      hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
        if (cancelled) return;
        setIsLive(Boolean(data.details.live));
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        if (cancelled) return;
        recoveries = 0;
        setBuffering(false);
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;
        recoveries += 1;

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && recoveries <= RECOVERIES) {
          setBuffering(true);
          // The second failure means the line, not the CDN, is the problem:
          // hand the ladder back to ABR rather than pin a rung the
          // connection cannot carry. (-1 = automatic level selection.)
          if (recoveries >= 2) hls.nextLevel = -1;
          setTimeout(() => {
            if (cancelled) return;
            // A manifest that never arrived is reloaded; a manifest that did
            // only needs its fragments restarted.
            if (hls.media) hls.startLoad();
            else hls.loadSource(src);
          }, 700 * recoveries);
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recoveries <= RECOVERIES) {
          hls.recoverMediaError();
          return;
        }

        const message =
          data.type === Hls.ErrorTypes.NETWORK_ERROR
            ? 'The stream could not be reached.'
            : data.type === Hls.ErrorTypes.MEDIA_ERROR
              ? 'The video could not be decoded.'
              : 'Playback failed.';
        fail(message);
      });

      hls.loadSource(src);
      hls.attachMedia(video);

      // A slow server can drip segments forever without producing a fatal
      // request error. Give ABR time to find a sustainable rung first, then
      // hand a genuinely dry player to the watch page for server failover.
      let dryStartedAt = 0;
      let stallFailed = false;
      watchId = window.setInterval(() => {
        if (cancelled || stallFailed || hlsRef.current !== hls) return;
        if (
          video.paused ||
          video.ended ||
          video.seeking ||
          video.currentTime === 0 ||
          video.readyState >= 3
        ) {
          dryStartedAt = 0;
          return;
        }

        const now = performance.now();
        if (dryStartedAt === 0) {
          dryStartedAt = now;
        } else if (now - dryStartedAt >= STALL_FATAL_MS) {
          stallFailed = true;
          fail('This server could not sustain playback.');
        }
      }, 500);
    };

    void start();

    return () => {
      cancelled = true;
      video.removeEventListener('loadedmetadata', startFile);
      if (watchId !== null) window.clearInterval(watchId);
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [src, kind, attempt]);

  const setLevel = React.useCallback((index: number) => {
    const hls = hlsRef.current;
    if (!hls) return;
    if (index === -1) hls.nextLevel = -1;
    else hls.currentLevel = index;
    setLevelIndex(index);
  }, []);

  const setAudioTrack = React.useCallback((index: number) => {
    const hls = hlsRef.current;
    if (hls) hls.audioTrack = index;
    else if (videoRef.current) selectFileTrack(fileTracks(videoRef.current) ?? [], index);
    setAudioTrackIndex(index);
  }, []);

  const reload = React.useCallback(() => {
    attemptRef.current += 1;
    setAttempt(attemptRef.current);
  }, []);

  return {
    videoRef,
    levels,
    levelIndex,
    setLevel,
    audioTracks,
    audioTrackIndex,
    setAudioTrack,
    isLive,
    buffering,
    ready,
    reload,
  };
}
