// StreamPlay's Vidlink source, adapted to Reelhouse's provider contract.
//
// Cinemeta maps the IMDb id to TMDB; Vidlink then returns short-lived HLS or
// progressive URLs and captions. CloudStream is not embedded or required.

import type { MediaKind } from '@/lib/types';
import type { ProviderSourceCandidate, ProviderSubtitle } from '@/lib/server/providers/types';

export const VIDLINK_PROVIDER_ID = 'streamplay-vidlink';
export const VIDLINK_PROVIDER_LABEL = 'StreamPlay · Vidlink';

const IMDB_ID = /^tt\d+$/;
const MAX_SOURCES = 8;
const MAX_SUBTITLES = 40;
const MOBILE_MEDIA_USER_AGENT =
  'com.community.oneroom/50020115 (Linux; U; Android 15; en_US; OPPO CPH2579; Build/AP3A.240905.015.A2; Cronet/140.0.7339.51)';
const VIDLINK_API_HEADERS = {
  'User-Agent': 'Mozilla/5.0',
  Accept: 'application/json',
  Origin: 'https://vidlink.pro',
  Referer: 'https://vidlink.pro/',
  'X-Playback-Environment': 'standard',
};

export interface VidlinkQuery {
  readonly kind: MediaKind;
  readonly id?: string;
  readonly season?: number;
  readonly episode?: number;
  readonly preferredQuality?: string;
}

export interface VidlinkResponse {
  readonly status: number;
  readonly body: string;
}

export type VidlinkGet = (
  url: string,
  options?: { headers?: Record<string, string> },
) => Promise<VidlinkResponse>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function httpsUrl(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

function json(body: string, source: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error(`${source} returned invalid JSON`);
  }
}

async function fetchJson(
  get: VidlinkGet,
  url: string,
  source: string,
  headers?: Record<string, string>,
): Promise<unknown | null> {
  const response = await get(url, headers ? { headers } : undefined);
  if (response.status === 404) return null;
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${source} answered HTTP ${response.status}`);
  }
  return json(response.body, source);
}

function qualityValue(quality: string): number {
  return Number.parseInt(quality, 10) || 0;
}

function qualityLabel(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (normalized === '4k' || normalized === 'uhd') return '2160p';
  if (normalized === '8k') return '4320p';
  const height = qualityValue(normalized);
  return height > 0 ? `${height}p` : 'auto';
}

function sizeBytes(value: unknown): number | undefined {
  const size = typeof value === 'number' ? value : Number(text(value));
  return Number.isSafeInteger(size) && size > 0 ? Math.round(size) : undefined;
}

function mediaHeaders(value: unknown, hls: boolean): {
  headers: Record<string, string>;
  referer?: string;
} {
  const headers: Record<string, string> = hls
    ? { 'user-agent': 'Mozilla/5.0', accept: '*/*', origin: 'https://vidlink.pro' }
    : { 'user-agent': MOBILE_MEDIA_USER_AGENT, accept: '*/*' };
  let referer: string | undefined = hls ? 'https://vidlink.pro/' : undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { headers, referer };

  for (const [name, raw] of Object.entries(value)) {
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 16_384 || /[\r\n]/.test(raw)) continue;
    const normalized = name.toLowerCase();
    if (normalized === 'referer') {
      referer = httpsUrl(raw) ?? referer;
    } else if (normalized === 'origin' || normalized === 'user-agent' || normalized === 'accept') {
      headers[normalized] = raw.trim();
    }
  }
  return { headers, referer };
}

const SUBTITLE_LANGUAGES: Readonly<Record<string, string>> = {
  english: 'en', spanish: 'es', french: 'fr', hindi: 'hi', indonesian: 'id',
  portuguese: 'pt', urdu: 'ur', german: 'de', arabic: 'ar', italian: 'it',
  japanese: 'ja', korean: 'ko', chinese: 'zh', tamil: 'ta', telugu: 'te',
};

function subtitlesOf(value: unknown): ProviderSubtitle[] {
  if (!Array.isArray(value)) return [];
  const subtitles: ProviderSubtitle[] = [];
  const seen = new Set<string>();
  for (const row of value) {
    if (subtitles.length >= MAX_SUBTITLES || !row || typeof row !== 'object') continue;
    const entry = row as { url?: unknown; language?: unknown; type?: unknown };
    const url = httpsUrl(entry.url);
    const label = text(entry.language) || 'Unknown';
    const normalized = label.toLowerCase();
    const language = SUBTITLE_LANGUAGES[normalized]
      ?? (/^[a-z]{2,3}(?:-[a-z0-9]+)?$/i.test(normalized) ? normalized : 'und');
    const type = text(entry.type).toLowerCase();
    if (!url || (type && type !== 'srt' && type !== 'vtt') || seen.has(`${url}|${language}`)) continue;
    seen.add(`${url}|${language}`);
    subtitles.push({ url, language, label, kind: 'subtitles' });
  }
  return subtitles;
}

function playlistHeaders(url: string): unknown {
  try {
    const encoded = new URL(url).searchParams.get('headers');
    return encoded ? JSON.parse(encoded) as unknown : null;
  } catch {
    return null;
  }
}

function sourceScore(candidate: ProviderSourceCandidate, preferredQuality?: string): number {
  const quality = qualityValue(candidate.quality ?? 'auto');
  const wanted = qualityValue(preferredQuality ?? 'auto');
  const sizePenalty = Math.min(100, (candidate.sizeBytes ?? 0) / 1024 ** 3);
  if (wanted > 0) {
    return (quality === 0 || quality <= wanted ? 20_000 : 0)
      + quality
      + (candidate.kind === 'hls' ? 60 : 0)
      - sizePenalty;
  }
  return (candidate.kind === 'hls' ? 10_000 : 0)
    + (quality === 0 ? 4_500 : 5_000 - Math.abs(quality - 1080))
    - sizePenalty;
}

/** Resolves StreamPlay's Vidlink source without requiring an account or key. */
export async function vidlinkCandidates(
  query: VidlinkQuery,
  get: VidlinkGet,
): Promise<readonly ProviderSourceCandidate[]> {
  const id = query.id?.trim().toLowerCase() ?? '';
  if (!IMDB_ID.test(id)) return [];
  if (query.kind === 'tv') {
    if (!Number.isSafeInteger(query.season) || !Number.isSafeInteger(query.episode)) return [];
    if ((query.season ?? 0) < 1 || (query.episode ?? 0) < 1) return [];
  }

  const type = query.kind === 'tv' ? 'series' : 'movie';
  const metadata = await fetchJson(
    get,
    `https://v3-cinemeta.strem.io/meta/${type}/${id}.json`,
    'Cinemeta metadata',
  );
  if (!metadata || typeof metadata !== 'object') return [];
  const tmdbValue = (metadata as { meta?: { moviedb_id?: unknown } }).meta?.moviedb_id;
  const tmdbId = typeof tmdbValue === 'number' ? tmdbValue : Number(text(tmdbValue));
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return [];

  const encrypted = await fetchJson(
    get,
    `https://enc-dec.app/api/enc-vidlink?text=${tmdbId}`,
    'Vidlink id resolver',
  );
  if (!encrypted || typeof encrypted !== 'object') return [];
  const encryptedId = text((encrypted as { result?: unknown }).result);
  if (!encryptedId || encryptedId.length > 8_192) return [];

  const path = query.kind === 'tv'
    ? `tv/${encodeURIComponent(encryptedId)}/${query.season}/${query.episode}`
    : `movie/${encodeURIComponent(encryptedId)}`;
  const payload = await fetchJson(
    get,
    `https://vidlink.pro/api/b/${path}`,
    'Vidlink',
    VIDLINK_API_HEADERS,
  );
  if (!payload || typeof payload !== 'object') return [];
  const stream = (payload as { stream?: unknown }).stream;
  if (!stream || typeof stream !== 'object' || Array.isArray(stream)) return [];

  const subtitles = subtitlesOf((stream as { captions?: unknown }).captions);
  const candidates: ProviderSourceCandidate[] = [];
  const seen = new Set<string>();
  const add = (
    rawUrl: unknown,
    kind: 'hls' | 'mp4',
    quality: string,
    rawHeaders: unknown,
    rawSize?: unknown,
  ) => {
    const url = httpsUrl(rawUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const { headers, referer } = mediaHeaders(rawHeaders, kind === 'hls');
    candidates.push({
      url,
      kind,
      quality,
      label: VIDLINK_PROVIDER_LABEL,
      headers,
      referer,
      subtitles,
      sizeBytes: sizeBytes(rawSize),
    });
  };

  const playlist = (stream as { playlist?: unknown }).playlist;
  add(playlist, 'hls', 'auto', playlistHeaders(text(playlist)));

  const qualities = (stream as { qualities?: unknown }).qualities;
  if (qualities && typeof qualities === 'object' && !Array.isArray(qualities)) {
    for (const [key, value] of Object.entries(qualities)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const rendition = value as {
        type?: unknown;
        url?: unknown;
        headers?: unknown;
        size?: unknown;
      };
      const url = httpsUrl(rendition.url);
      if (!url) continue;
      const hls = text(rendition.type).toLowerCase().includes('m3u8') || /\.m3u8$/i.test(new URL(url).pathname);
      if (!hls && /\.mpd$/i.test(new URL(url).pathname)) continue;
      add(url, hls ? 'hls' : 'mp4', qualityLabel(key), rendition.headers, rendition.size);
    }
  }

  return candidates
    .sort((a, b) => sourceScore(b, query.preferredQuality) - sourceScore(a, query.preferredQuality))
    .slice(0, MAX_SOURCES);
}
