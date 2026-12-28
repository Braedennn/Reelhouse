// Android source preflight: inspect actual HLS audio renditions and measure a
// small media transfer before Auto chooses a server. Provider language labels
// are used only when the playlist does not declare renditions of its own.

import { attributes, hlsAudioTracks, isEnglishAudio, isForeignAudio } from '@/lib/audio-language';
export { hlsAudioTracks, isEnglishAudio, isForeignAudio } from '@/lib/audio-language';
import type { AndroidResponse } from './http';
import type {
  ProviderAudioTrack,
  ProviderSourceCandidate,
} from '@/lib/server/providers/types';

const PLAYLIST_TIMEOUT_MS = 4_000;
const MEDIA_TIMEOUT_MS = 3_500;
const PROBE_BYTES = 128 * 1024;

export interface AndroidSourceProbe {
  readonly alive?: boolean;
  readonly latencyMs: number;
  readonly throughputBps?: number;
  readonly audioTracks: readonly ProviderAudioTrack[];
  readonly hasEnglish: boolean;
  readonly foreignOnly: boolean;
  readonly note?: string;
}

export interface AndroidProbeTransport {
  get(
    url: string,
    options?: { headers?: Record<string, string>; timeoutMs?: number },
  ): Promise<AndroidResponse>;
  peek(
    url: string,
    bytes: number,
    options?: { headers?: Record<string, string>; timeoutMs?: number },
  ): Promise<AndroidResponse>;
}

interface Variant {
  readonly uri: string;
  readonly width: number;
  readonly bandwidth: number;
}

function languageAssessment(
  candidate: ProviderSourceCandidate,
  manifestTracks: readonly ProviderAudioTrack[],
): Pick<AndroidSourceProbe, 'audioTracks' | 'hasEnglish' | 'foreignOnly'> {
  // Actual playlist metadata wins over a provider's filename/description.
  const tracks = manifestTracks.length > 0 ? manifestTracks : candidate.audioTracks ?? [];
  const hasEnglish = tracks.some((track) => isEnglishAudio(track.language, track.label));
  const hasForeign = tracks.some((track) => isForeignAudio(track.language, track.label));
  return { audioTracks: tracks, hasEnglish, foreignOnly: hasForeign && !hasEnglish };
}

function successful(response: AndroidResponse): boolean {
  return response.status >= 200 && response.status < 300;
}

function mediaHeaders(candidate: ProviderSourceCandidate, url: string): Record<string, string> {
  let sameOrigin = true;
  try {
    sameOrigin = new URL(url).origin === new URL(candidate.url).origin;
  } catch {
    sameOrigin = false;
  }
  const headers = Object.fromEntries(Object.entries(candidate.headers ?? {}).filter(([name]) => {
    if (sameOrigin) return true;
    return !/^(?:authorization|proxy-authorization|cookie|x-mb-token)$/i.test(name);
  }));
  return {
    ...headers,
    ...(candidate.referer ? { referer: candidate.referer } : {}),
  };
}

function childUrl(uri: string, baseUrl: string, sourceUrl: string): string {
  const child = new URL(uri, baseUrl);
  if (child.protocol !== 'https:' || !child.hostname) throw new Error('Playlist child must use HTTPS');
  const token = new URL(sourceUrl).searchParams.get('token');
  if (token && child.origin === new URL(sourceUrl).origin) {
    child.searchParams.delete('token');
    child.searchParams.set('token', token);
  }
  return child.toString();
}

function playlistUris(body: string): string[] {
  return body.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
}

function variants(body: string): Variant[] {
  const lines = body.split(/\r?\n/);
  const result: Variant[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim() ?? '';
    if (!line.toUpperCase().startsWith('#EXT-X-STREAM-INF:')) continue;
    const values = attributes(line.slice(line.indexOf(':') + 1));
    const [width = '0'] = (values.RESOLUTION ?? '0x0').split('x');
    let uri = '';
    for (let child = index + 1; child < lines.length; child += 1) {
      const candidate = lines[child]?.trim() ?? '';
      if (!candidate || candidate.startsWith('#')) continue;
      uri = candidate;
      index = child;
      break;
    }
    if (!uri) continue;
    result.push({
      uri,
      width: Number(width) || 0,
      bandwidth: Number(values['AVERAGE-BANDWIDTH'] ?? values.BANDWIDTH) || 0,
    });
  }
  return result;
}

/** Measures the rung Auto is likely to play instead of a costly 4K outlier. */
function playbackVariant(body: string, preferredQuality: string | undefined): Variant | null {
  const available = variants(body);
  if (available.length === 0) return null;
  const quality = Number.parseInt(preferredQuality ?? 'auto', 10) || 1080;
  const targetWidth = quality >= 4320 ? 7680
    : quality >= 2160 ? 3840
      : quality >= 1440 ? 2560
        : quality >= 1080 ? 1920
          : quality >= 720 ? 1280
            : quality >= 480 ? 854
              : quality >= 360 ? 640 : 426;
  const sorted = [...available].sort((a, b) => b.width - a.width || b.bandwidth - a.bandwidth);
  return sorted.find((variant) => variant.width > 0 && variant.width <= targetWidth)
    ?? sorted[sorted.length - 1]
    ?? null;
}

function looksLikeMedia(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x47 && (bytes.length < 189 || bytes[188] === 0x47)) return true;
  if (bytes.length >= 8) {
    const box = String.fromCharCode(...bytes.subarray(4, 8));
    if (box === 'ftyp' || box === 'styp' || box === 'moof' || box === 'moov') return true;
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true;
  // ADTS audio-only HLS segment.
  return bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0;
}

function failed(
  candidate: ProviderSourceCandidate,
  started: number,
  note: string,
  manifestTracks: readonly ProviderAudioTrack[] = [],
): AndroidSourceProbe {
  return {
    alive: false,
    latencyMs: Math.max(1, Date.now() - started),
    ...languageAssessment(candidate, manifestTracks),
    note,
  };
}

async function measure(
  url: string,
  candidate: ProviderSourceCandidate,
  transport: AndroidProbeTransport,
  started: number,
  manifestTracks: readonly ProviderAudioTrack[],
): Promise<AndroidSourceProbe> {
  const transferStarted = Date.now();
  try {
    const response = await transport.peek(url, PROBE_BYTES, {
      headers: mediaHeaders(candidate, url),
      timeoutMs: MEDIA_TIMEOUT_MS,
    });
    const latencyMs = Math.max(1, Date.now() - started);
    const transferMs = Math.max(1, Date.now() - transferStarted);
    const throughputBps = (response.bytes.byteLength * 8_000) / transferMs;
    if (!successful(response)) {
      return {
        alive: false,
        latencyMs,
        throughputBps,
        ...languageAssessment(candidate, manifestTracks),
        note: `media HTTP ${response.status}`,
      };
    }
    const recognized = looksLikeMedia(response.bytes);
    return {
      // A successful encrypted segment or an unfamiliar BMFF box is unverified,
      // not dead. Keep it eligible for Media3 and source failover.
      alive: recognized ? true : undefined,
      latencyMs,
      throughputBps,
      ...languageAssessment(candidate, manifestTracks),
      note: recognized ? undefined : 'media payload not recognized',
    };
  } catch (error) {
    return {
      ...failed(candidate, started, error instanceof Error ? error.message : 'media unreachable', manifestTracks),
    };
  }
}

export async function probeAndroidSource(
  candidate: ProviderSourceCandidate,
  transport: AndroidProbeTransport,
  preferredQuality?: string,
): Promise<AndroidSourceProbe> {
  const started = Date.now();
  const headers = mediaHeaders(candidate, candidate.url);
  if (candidate.kind === 'mp4') return measure(candidate.url, candidate, transport, started, []);

  let response: AndroidResponse;
  try {
    response = await transport.get(candidate.url, {
      headers: { accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,*/*', ...headers },
      timeoutMs: PLAYLIST_TIMEOUT_MS,
    });
  } catch (error) {
    return failed(candidate, started, error instanceof Error ? error.message : 'playlist unreachable');
  }
  if (!successful(response)) return failed(candidate, started, `playlist HTTP ${response.status}`);
  if (!response.body.includes('#EXTM3U')) return failed(candidate, started, 'response is not an HLS playlist');

  const manifestTracks = hlsAudioTracks(response.body);
  const language = languageAssessment(candidate, manifestTracks);
  // Do not spend media bandwidth measuring a server Auto will reject.
  if (language.foreignOnly) {
    return { alive: false, latencyMs: Math.max(1, Date.now() - started), ...language, note: 'No English audio rendition' };
  }

  let playlistBase = response.url || candidate.url;
  let mediaPlaylist = response.body;
  if (/#EXT-X-STREAM-INF/i.test(response.body)) {
    const variant = playbackVariant(response.body, preferredQuality);
    if (!variant) return failed(candidate, started, 'master playlist has no variants', manifestTracks);
    try {
      const variantUrl = childUrl(variant.uri, playlistBase, candidate.url);
      const variantResponse = await transport.get(variantUrl, {
        headers: mediaHeaders(candidate, variantUrl),
        timeoutMs: PLAYLIST_TIMEOUT_MS,
      });
      if (!successful(variantResponse)) {
        return failed(candidate, started, `variant HTTP ${variantResponse.status}`, manifestTracks);
      }
      playlistBase = variantResponse.url || variantUrl;
      mediaPlaylist = variantResponse.body;
    } catch (error) {
      return failed(candidate, started, error instanceof Error ? error.message : 'variant unreachable', manifestTracks);
    }
  }

  const segments = playlistUris(mediaPlaylist);
  const first = segments[0];
  if (!first) return failed(candidate, started, 'media playlist is empty', manifestTracks);
  try {
    return await measure(childUrl(first, playlistBase, candidate.url), candidate, transport, started, manifestTracks);
  } catch (error) {
    return failed(candidate, started, error instanceof Error ? error.message : 'invalid media URL', manifestTracks);
  }
}

export function unprobedAndroidSource(candidate: ProviderSourceCandidate): AndroidSourceProbe {
  return { latencyMs: 0, ...languageAssessment(candidate, []) };
}

export function androidSourceScore(
  candidate: ProviderSourceCandidate,
  probe: AndroidSourceProbe,
  preferredQuality?: string,
): number {
  if (probe.foreignOnly) return Number.NEGATIVE_INFINITY;
  const language = probe.hasEnglish ? 1_000_000 : 0;
  const health = probe.alive === true ? 100_000 : probe.alive === undefined ? 50_000 : 0;
  const throughput = (probe.throughputBps ?? 0) > 0
    ? Math.min(20_000, Math.log2(1 + (probe.throughputBps ?? 0) / 1_000_000) * 2_000)
    : 0;
  const latencyPenalty = Math.min(2_000, probe.latencyMs / 5);
  const adaptiveBonus = candidate.kind === 'hls' ? 3_000 : 0;
  const sizePenalty = Math.min(1_000, ((candidate.sizeBytes ?? 0) / 1024 ** 3) * 100);
  const wanted = Number.parseInt(preferredQuality ?? 'auto', 10) || 0;
  const quality = Number.parseInt(candidate.quality ?? 'auto', 10) || 0;
  const qualityScore = wanted > 0
    ? (quality === 0 || quality <= wanted ? 30_000 : 0) + Math.min(quality, wanted) * 10
    : 0;
  return language + health + qualityScore + adaptiveBonus + throughput - latencyPenalty - sizePenalty;
}

export async function mapAndroidProbes<T>(
  items: readonly T[],
  limit: number,
  deadline: number,
  worker: (item: T) => Promise<AndroidSourceProbe>,
): Promise<(AndroidSourceProbe | undefined)[]> {
  const results = new Array<AndroidSourceProbe | undefined>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length && Date.now() < deadline) {
      const index = cursor++;
      const item = items[index] as T;
      try {
        results[index] = await worker(item);
      } catch {
        results[index] = undefined;
      }
    }
  });
  // A native request cannot always be cancelled from JavaScript. Never let a
  // non-responsive or range-ignoring host hold source discovery past the
  // overall deadline; late worker results are ignored by the returned UI.
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(runners).then(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
    }),
  ]);
  if (timer !== undefined) clearTimeout(timer);
  return results;
}
