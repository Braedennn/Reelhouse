import { registerPlugin } from '@capacitor/core';
import { activateSourceHeaders, originReferer, sourceRequestHeaders } from './hls-loader';
import { requireHttpsUrl } from './http';
import type { StreamKind, SubtitleTrack } from '@/lib/types';

export interface NativePlaybackProgress {
  readonly position: number;
  readonly duration: number;
}

export interface NativePlaybackResult extends NativePlaybackProgress {
  readonly ended: boolean;
  readonly error?: string;
}

interface NativePlayerPlugin {
  play(options: {
    url: string;
    kind: StreamKind;
    referer: string;
    headers: Record<string, string>;
    subtitles: readonly {
      url: string;
      label: string;
      language: string;
      default: boolean;
    }[];
    title?: string;
    startAt?: number;
    preferredQuality?: string;
    autoPlay: boolean;
    pictureFit: 'contain' | 'cover';
  }): Promise<NativePlaybackResult>;
  close(): Promise<void>;
  addListener(
    eventName: 'progress',
    listener: (progress: NativePlaybackProgress) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const plugin = registerPlugin<NativePlayerPlugin>('NativePlayer');

function originalUrl(src: string): string {
  return src.replace(/^reelhouse:\/\/(?:man|var|seg)\//, 'https://');
}

export async function playNative(
  options: {
    src: string;
    kind: StreamKind;
    subtitles?: readonly SubtitleTrack[];
    title?: string;
    startAt?: number;
    preferredQuality?: string;
    autoPlay: boolean;
    pictureFit: 'contain' | 'cover';
  },
  onProgress: (progress: NativePlaybackProgress) => void,
): Promise<NativePlaybackResult> {
  const url = requireHttpsUrl(originalUrl(options.src));
  activateSourceHeaders(url);
  const listener = await plugin.addListener('progress', onProgress);
  try {
    return await plugin.play({
      url,
      kind: options.kind,
      referer: originReferer(url) ?? '',
      headers: sourceRequestHeaders(url),
      subtitles: (options.subtitles ?? []).map((track) => ({
        url: track.url,
        label: track.label,
        language: track.language,
        default: track.default ?? false,
      })),
      title: options.title,
      startAt: options.startAt,
      preferredQuality: options.preferredQuality,
      autoPlay: options.autoPlay,
      pictureFit: options.pictureFit,
    });
  } finally {
    await listener.remove();
  }
}

export async function closeNativePlayer(): Promise<void> {
  try {
    await plugin.close();
  } catch {
    // The activity may already have finished and released its plugin call.
  }
}
