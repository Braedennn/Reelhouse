// PlavioHD's Stremio-compatible stream and subtitle API.
//
// MegaRepo installs CloudStream repositories; it is not itself an HTTP media
// API. PlavioHD is the maintained provider bridge Reelhouse uses instead. The
// response mapping is shared by the Windows provider and the Android client so
// both platforms see the same source names, qualities, headers and subtitles.

import type { MediaKind } from '@/lib/types';
import type { ProviderSourceCandidate, ProviderSubtitle } from '@/lib/server/providers/types';

export const PLAVIO_PROVIDER_ID = 'plaviohd';
export const PLAVIO_PROVIDER_LABEL = 'PlavioHD';
export const PLAVIO_STREAM_BASE = 'https://hd.plavio.site';
export const PLAVIO_SUBTITLE_BASE = 'https://subs.plavio.site';

const IMDB_ID = /^tt\d+$/;
const MAX_STREAMS = 32;
const MAX_SUBTITLES = 80;
const ALLOWED_HEADERS = new Set([
  'accept',
  'accept-language',
  'origin',
  'user-agent',
  'x-mb-token',
]);

export interface PlavioQuery {
  readonly kind: MediaKind;
  readonly id?: string;
  readonly title: string;
  readonly year?: number;
  readonly season?: number;
  readonly episode?: number;
  readonly preferredQuality?: string;
}

export interface PlavioResponse {
  readonly status: number;
  readonly body: string;
}

export type PlavioGet = (url: string) => Promise<PlavioResponse>;

interface PlavioBehaviorHints {
  readonly filename?: unknown;
  readonly notWebReady?: unknown;
  readonly proxyHeaders?: {
    readonly request?: unknown;
  };
  readonly videoSize?: unknown;
}

interface PlavioStream {
  readonly name?: unknown;
  readonly title?: unknown;
  readonly url?: unknown;
  readonly behaviorHints?: PlavioBehaviorHints;
}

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

function resourceId(query: PlavioQuery): string | null {
  const id = query.id?.trim().toLowerCase() ?? '';
  if (!IMDB_ID.test(id)) return null;
  if (query.kind === 'movie') return id;

  const season = query.season;
  const episode = query.episode;
  if (!Number.isSafeInteger(season) || !Number.isSafeInteger(episode)) return null;
  if ((season ?? 0) < 1 || (episode ?? 0) < 1) return null;
  return `${id}:${season}:${episode}`;
}

export function plavioUrls(query: PlavioQuery): { stream: string; subtitles: string } | null {
  const id = resourceId(query);
  if (!id) return null;
  const type = query.kind === 'tv' ? 'series' : 'movie';
  return {
    stream: `${PLAVIO_STREAM_BASE}/stream/${type}/${id}.json`,
    subtitles: `${PLAVIO_SUBTITLE_BASE}/subtitles/${type}/${id}.json`,
  };
}

function qualityOf(stream: PlavioStream): string {
  const description = [
    text(stream.name),
    text(stream.title),
    text(stream.behaviorHints?.filename),
  ].join(' ');
  const heights = [...description.matchAll(/\b(4320|2160|1440|1080|720|576|480|360|240)p\b/gi)]
    .map((match) => Number(match[1]));
  if (heights.length > 0) return `${Math.max(...heights)}p`;
  if (/\b8k\b/i.test(description)) return '4320p';
  if (/\b(?:4k|uhd)\b/i.test(description)) return '2160p';
  return 'auto';
}

function qualityValue(quality: string): number {
  return Number.parseInt(quality, 10) || 0;
}

const LANGUAGE_NAMES = [
  ['english', 'en'], ['spanish', 'es'], ['espanol', 'es'], ['castellano', 'es'],
  ['hindi', 'hi'], ['tamil', 'ta'], ['telugu', 'te'], ['french', 'fr'],
  ['german', 'de'], ['portuguese', 'pt'], ['italian', 'it'], ['russian', 'ru'],
  ['japanese', 'ja'], ['korean', 'ko'], ['chinese', 'zh'], ['mandarin', 'zh'],
  ['arabic', 'ar'], ['bengali', 'bn'], ['malayalam', 'ml'], ['kannada', 'kn'],
  ['marathi', 'mr'], ['punjabi', 'pa'], ['urdu', 'ur'], ['thai', 'th'],
  ['vietnamese', 'vi'], ['indonesian', 'id'], ['turkish', 'tr'], ['polish', 'pl'],
] as const;

/** Languages declared by the provider, not guessed from the movie's origin. */
function audioLanguages(stream: PlavioStream): string[] {
  const title = text(stream.title);
  // Provider details follow the filename on the second line. Excluding the
  // filename itself avoids treating "The Italian Job" as Italian-only audio.
  const details = title.includes('\n') ? title.slice(title.indexOf('\n') + 1) : title;
  const description = details
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]+/g, ' ');
  const padded = ` ${description} `;
  return [...new Set(
    LANGUAGE_NAMES.filter(([name]) => padded.includes(` ${name} `)).map(([, code]) => code),
  )];
}

function sourceScore(
  candidate: ProviderSourceCandidate,
  languages: readonly string[],
  preferredQuality?: string,
): number {
  const quality = qualityValue(candidate.quality ?? 'auto');
  const sizeGb = (candidate.sizeBytes ?? 0) / 1024 ** 3;
  const sizePenalty = Math.min(400, sizeGb * 5);
  const languageBonus = languages.includes('en') ? 150 : languages.length === 0 ? 0 : -150;
  const wanted = qualityValue(preferredQuality ?? 'auto');

  if (wanted > 0) {
    const withinCeiling = quality === 0 || quality <= wanted;
    return (withinCeiling ? 20_000 : 0)
      + Math.min(quality, wanted)
      + (candidate.kind === 'hls' ? 60 : 0)
      + languageBonus
      - sizePenalty;
  }

  // HLS can step down when the connection dips. Progressive files cannot, so
  // Auto prefers a sustainable 1080p file over a very-high-bitrate 4K remux.
  const deliveryScore = candidate.kind === 'hls'
    ? Math.min(quality || 1080, 1080) + 1_800 - Math.max(0, quality - 1080) * 0.25
    : Math.min(quality || 1080, 1080) - Math.max(0, quality - 1080) * 2;
  return deliveryScore + languageBonus - sizePenalty;
}

function sourceLabel(stream: PlavioStream, query: PlavioQuery): string {
  let label = text(stream.name).replace(/\s+(?:\d{3,4}p|4k|8k)$/i, '').trim();
  const title = query.title.trim();
  if (title && label.toLowerCase().startsWith(title.toLowerCase())) {
    label = label.slice(title.length).trim();
    if (query.year && label.startsWith(String(query.year))) {
      label = label.slice(String(query.year).length).trim();
    }
  }
  return label || PLAVIO_PROVIDER_LABEL;
}

function sizeOf(stream: PlavioStream): number | undefined {
  const declared = stream.behaviorHints?.videoSize;
  if (typeof declared === 'number' && Number.isFinite(declared) && declared > 0) {
    return Math.round(declared);
  }

  const description = `${text(stream.title)}\n${text(stream.behaviorHints?.filename)}`;
  const match = description.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(KB|MB|GB|TB)\b/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = match[2]?.toUpperCase();
  const multiplier = unit === 'TB'
    ? 1024 ** 4
    : unit === 'GB'
      ? 1024 ** 3
      : unit === 'MB'
        ? 1024 ** 2
        : 1024;
  const bytes = Math.round(amount * multiplier);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}

function requestHeaders(stream: PlavioStream): {
  headers: Record<string, string>;
  referer?: string;
} {
  const raw = stream.behaviorHints?.proxyHeaders?.request;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { headers: {} };

  const headers: Record<string, string> = {};
  let referer: string | undefined;
  for (const [name, value] of Object.entries(raw)) {
    if (
      typeof value !== 'string'
      || !value.trim()
      || value.length > 16_384
      || /[\r\n]/.test(value)
    ) continue;
    const normalized = name.toLowerCase();
    if (normalized === 'referer') {
      referer = httpsUrl(value) ?? undefined;
    } else if (ALLOWED_HEADERS.has(normalized)) {
      headers[normalized] = value.trim();
    }
  }
  return { headers, referer };
}

function parseSubtitles(body: string): ProviderSubtitle[] {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return [];
  }
  if (!payload || typeof payload !== 'object') return [];
  const rows = (payload as { subtitles?: unknown }).subtitles;
  if (!Array.isArray(rows)) return [];

  const subtitles: ProviderSubtitle[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (subtitles.length >= MAX_SUBTITLES || !row || typeof row !== 'object') continue;
    const entry = row as { url?: unknown; lang?: unknown; language?: unknown; id?: unknown };
    const url = httpsUrl(entry.url);
    const language = text(entry.lang ?? entry.language).toLowerCase() || 'und';
    if (!url || seen.has(`${url}|${language}`)) continue;
    seen.add(`${url}|${language}`);
    subtitles.push({
      url,
      language,
      label: language === 'und' ? 'Unknown' : language.toUpperCase(),
      kind: 'subtitles',
    });
  }
  return subtitles;
}

function parseStreams(body: string, subtitles: readonly ProviderSubtitle[], query: PlavioQuery) {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error('PlavioHD returned invalid JSON');
  }
  if (!payload || typeof payload !== 'object') throw new Error('PlavioHD returned an invalid response');
  const rows = (payload as { streams?: unknown }).streams;
  if (!Array.isArray(rows)) throw new Error('PlavioHD returned no stream list');

  const candidates: ProviderSourceCandidate[] = [];
  const languagesByUrl = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const stream = row as PlavioStream;
    if (stream.behaviorHints?.notWebReady === true) continue;
    const url = httpsUrl(stream.url);
    if (!url || seen.has(url)) continue;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    // Reelhouse supports HLS and progressive files, not DASH or external
    // handoffs. Extensionless file CDNs and PlavioHD's /extract/ redirect are
    // progressive candidates; the resolver verifies their payloads.
    if (/\.mpd$/i.test(parsed.pathname)) continue;
    seen.add(url);
    const languages = audioLanguages(stream);
    languagesByUrl.set(url, languages);
    const { headers, referer } = requestHeaders(stream);
    candidates.push({
      url,
      kind: /\.m3u8$/i.test(parsed.pathname) ? 'hls' : 'mp4',
      quality: qualityOf(stream),
      label: sourceLabel(stream, query),
      headers,
      referer,
      subtitles,
      audioTracks: languages.map((language, index) => ({
        id: `provider-audio-${index}`,
        label: language === 'en' ? 'English' : language.toUpperCase(),
        language,
      })),
      sizeBytes: sizeOf(stream),
    });
  }

  // A source explicitly marked Hindi/Spanish/etc. is not an English fallback
  // merely because the provider returned no English-labelled row. Unknown
  // language remains eligible for native track inspection.
  const eligible = candidates.filter((candidate) => {
    const languages = languagesByUrl.get(candidate.url) ?? [];
    return languages.length === 0 || languages.includes('en');
  });

  return eligible
    .sort((a, b) =>
      sourceScore(b, languagesByUrl.get(b.url) ?? [], query.preferredQuality)
      - sourceScore(a, languagesByUrl.get(a.url) ?? [], query.preferredQuality))
    .slice(0, MAX_STREAMS);
}

/** Fetches one title's source pool. Subtitle failure never removes playback. */
export async function plavioCandidates(
  query: PlavioQuery,
  get: PlavioGet,
): Promise<readonly ProviderSourceCandidate[]> {
  const urls = plavioUrls(query);
  if (!urls) return [];

  const subtitlePromise = get(urls.subtitles).catch(() => null);
  const response = await get(urls.stream);
  if (response.status === 404) return [];
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`PlavioHD answered HTTP ${response.status}`);
  }
  const subtitleResponse = await subtitlePromise;
  const subtitles = subtitleResponse && subtitleResponse.status >= 200 && subtitleResponse.status < 300
    ? parseSubtitles(subtitleResponse.body)
    : [];
  return parseStreams(response.body, subtitles, query);
}
