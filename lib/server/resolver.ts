// The resolver — the app's own "scraper" turned into a server pool.
//
// What happens here, for one episode:
//
//   1. Every configured provider is asked for the episode's media URLs.
//   2. Each candidate is health-probed: the manifest is fetched, its last
//      segment is peeked at, and the first bytes are checked to make sure
//      the payload really is media and not a placeholder picture.
//   3. The survivors are scored by quality, latency and reachability, and
//      returned best-first.
//
// The rules that make this survive hours of use:
//
//   - every upstream call has a hard deadline, and one resolve never spends
//     more than RESOLVE_BUDGET_MS in total
//   - a resolve that comes back empty keeps serving the last good pool,
//     flagged stale, rather than showing the user an empty server list
//   - the upstream URL never leaves the server: the renderer gets a
//     same-origin proxy URL built from a stable source id

import { englishIndex, foreignOnly, hlsAudioTracks } from '@/lib/audio-language';
import { probePool } from '@/lib/server/probe-pool';
import crypto from 'node:crypto';
import { upstreamPeek, upstreamText } from '@/lib/server/upstream';
import { approveOrigin, isSafePublicUrl } from '@/lib/server/origins';
import { loadedProviders } from '@/lib/server/providers/registry';
import type {
  Provider,
  ProviderEpisode,
  ProviderQuery,
  ProviderSourceCandidate,
} from '@/lib/server/providers/types';
import type {
  AudioTrack,
  MediaKind,
  PlaybackSource,
  ProviderReport,
  ResolveResult,
  ResolveState,
  SubtitleTrack,
} from '@/lib/types';
import { qualityLabel } from '@/lib/quality';

/* ------------------------------------------------------------------ */
/* The upstream store                                                   */
/* ------------------------------------------------------------------ */

interface UpstreamRecord {
  readonly url: string;
  readonly kind: 'hls' | 'mp4';
  readonly referer?: string;
  readonly headers?: Record<string, string>;
  readonly subtitles: readonly {
    readonly url: string;
    readonly language: string;
    readonly label?: string;
    readonly kind?: 'subtitles' | 'captions';
    readonly default?: boolean;
  }[];
  readonly audioTracks: readonly AudioTrack[];
  readonly providerId: string;
  readonly providerLabel: string;
  readonly quality: string;
  readonly sizeBytes?: number;
  readonly at: number;
}

const UPSTREAM = new Map<string, UpstreamRecord>();
const UPSTREAM_TTL_MS = 60 * 60_000;
const UPSTREAM_MAX = 512;

/** A short, URL-safe, stable id for a source. */
export function sourceIdFor(providerId: string, url: string): string {
  const digest = crypto.createHash('sha1').update(`${providerId}|${url}`).digest('hex');
  const safeProvider = providerId.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 20) || 'src';
  return `${safeProvider}-${digest.slice(0, 12)}`;
}

function storeUpstream(id: string, record: Omit<UpstreamRecord, 'at'>): void {
  UPSTREAM.set(id, { ...record, at: Date.now() });
  if (UPSTREAM.size <= UPSTREAM_MAX) return;
  const oldest = [...UPSTREAM.entries()].sort((a, b) => a[1].at - b[1].at);
  for (const [key] of oldest.slice(0, UPSTREAM.size - UPSTREAM_MAX)) {
    UPSTREAM.delete(key);
  }
}

/** The upstream record behind a source id, if it is still fresh. */
export function upstreamFor(id: string): UpstreamRecord | null {
  const record = UPSTREAM.get(id);
  if (!record) return null;
  if (Date.now() - record.at > UPSTREAM_TTL_MS) {
    UPSTREAM.delete(id);
    return null;
  }
  // Active playback keeps its proxy record alive. Deleting it on the original
  // resolve timestamp breaks every long movie at the one-hour mark.
  UPSTREAM.set(id, { ...record, at: Date.now() });
  return record;
}

/** A stable proxy URL for a stored source. */
export function proxyUrlFor(id: string, kind: 'hls' | 'mp4'): string {
  return kind === 'hls'
    ? `/api/hls/manifest?s=${encodeURIComponent(id)}`
    : `/api/media?s=${encodeURIComponent(id)}`;
}

/**
 * The viewer token behind a stored source's URL, if it carries one.
 *
 * The provider stamps it onto the source URL, and the proxies re-stamp it
 * onto the playlist's child URLs: the master playlist mints a token of its
 * own onto every variant line, and that one is stale by the time anything
 * asks for it — a URL carrying both is refused.
 */
function viewerTokenOf(recordUrl: string): string | null {
  try {
    return new URL(recordUrl).searchParams.get('token');
  } catch {
    return null;
  }
}

/** Re-stamps a playlist child URL with the source's live viewer token. */
export function restampToken(child: string, recordUrl: string): string {
  const token = viewerTokenOf(recordUrl);
  if (!token) return child;
  const stripped = child.replace(/([?&])token=[^&]*(?=&|$)/gi, '$1').replace(/[?&]$/, '');
  const separator = stripped.includes('?') ? '&' : '?';
  return `${stripped}${separator}token=${encodeURIComponent(token)}`;
}

/* ------------------------------------------------------------------ */
/* Health probing                                                       */
/* ------------------------------------------------------------------ */

const PROBE_TIMEOUT_MS = 4_000;
const SEGMENT_TIMEOUT_MS = 3_000;
const RESOLVE_BUDGET_MS = 18_000;
const MAX_CONCURRENCY = 10;

const QUALITY_WEIGHT: Record<string, number> = {
  '2160p': 46,
  '1440p': 42,
  '1080p': 34,
  '720p': 24,
  '480p': 14,
  '360p': 8,
  auto: 10,
};

/**
 * Do these bytes look like something a player can play?
 *
 * A placeholder image answers 200, carries a perfectly good content type and
 * still cannot be played. MPEG-TS starts with a sync byte every 188 bytes;
 * an ISO base media file starts with an "ftyp" box.
 */
export function looksLikeMedia(head: Buffer): boolean {
  if (head.length < 4) return false;
  if (head[0] === 0x47 && (head.length < 188 || head[188] === 0x47)) return true;
  if (head.length >= 8) {
    const box = head.subarray(4, 8).toString('latin1');
    if (box === 'ftyp' || box === 'styp' || box === 'moof' || box === 'moov') return true;
  }
  // Matroska / WebM.
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return true;
  // An MP4 whose ftyp box is not at offset zero.
  for (let offset = 4; offset < Math.min(head.length - 4, 64); offset += 4) {
    if (head.subarray(offset, offset + 4).toString('latin1') === 'ftyp') return true;
  }
  return false;
}

interface Probe {
  readonly tracks?: readonly AudioTrack[];
  readonly ok: boolean;
  readonly alive: boolean;
  readonly latencyMs: number;
  readonly height?: number;
  readonly width?: number;
  readonly sizeBytes?: number;
  readonly throughputBps?: number;
  readonly note?: string;
}

function parseSegments(body: string): string[] {
  const segments: string[] = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    segments.push(line);
  }
  return segments;
}

/** The widest rendition a master playlist offers, with its height. */
function masterResolution(body: string): { width: number; height: number } | undefined {
  let best: { width: number; height: number } | undefined;
  for (const match of body.matchAll(/RESOLUTION=(\d+)x(\d+)/gi)) {
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isFinite(width) || !Number.isFinite(height)) continue;
    if (!best || width > best.width) best = { width, height };
  }
  return best;
}

/** The top variant is the startup rung, so it is the one health must measure. */
function playbackVariant(body: string): string | null {
  const lines = body.split(/\r?\n/);
  let best: { uri: string; width: number; bandwidth: number } | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const tag = lines[index]?.trim() ?? '';
    if (!tag.toUpperCase().startsWith('#EXT-X-STREAM-INF:')) continue;
    const resolution = tag.match(/RESOLUTION=(\d+)x(\d+)/i);
    const width = Number(resolution?.[1] ?? 0);
    const bandwidth = Number(
      tag.match(/AVERAGE-BANDWIDTH=(\d+)/i)?.[1] ?? tag.match(/BANDWIDTH=(\d+)/i)?.[1] ?? 0,
    );
    let uri = '';
    for (let child = index + 1; child < lines.length; child += 1) {
      const line = lines[child]?.trim() ?? '';
      if (!line || line.startsWith('#')) continue;
      uri = line;
      index = child;
      break;
    }
    if (!uri) continue;
    if (!best || width > best.width || (width === best.width && bandwidth > best.bandwidth)) {
      best = { uri, width, bandwidth };
    }
  }

  return best?.uri ?? null;
}

async function probeHls(candidate: ProviderSourceCandidate): Promise<Probe> {
  const started = Date.now();
  const headers: Record<string, string> = {
    accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,*/*',
    ...candidate.headers,
  };
  if (candidate.referer) headers.referer = candidate.referer;

  let body: string;
  let playlistBase = candidate.url;
  try {
    const response = await upstreamText(candidate.url, {
      headers,
      timeoutMs: PROBE_TIMEOUT_MS,
      retries: 0,
    });
    if (response.status < 200 || response.status >= 300) {
      return {
        ok: false,
        alive: false,
        latencyMs: Date.now() - started,
        note: `HTTP ${response.status}`,
      };
    }
    body = response.body;
    playlistBase = response.url ?? playlistBase;
  } catch (error) {
    return {
      ok: false,
      alive: false,
      latencyMs: Date.now() - started,
      note: error instanceof Error ? error.message : 'unreachable',
    };
  }

  let latencyMs = Date.now() - started;
  const tracks = hlsAudioTracks(body).map((track, i) => ({ ...track, id: `audio-${i}` }));
  const isMaster = /#EXT-X-STREAM-INF/i.test(body);
  const segments = parseSegments(body);
  const resolution = masterResolution(body);

  // Probe the top variant the player starts on, not whichever low rung the
  // host happened to list first.
  let probeTarget = candidate.url;
  if (isMaster) {
    if (segments.length === 0) {
      return { ok: false, alive: false, latencyMs, note: 'master playlist has no variants' };
    }
    let variantUrl = playbackVariant(body) ?? segments[0] ?? '';
    try {
      variantUrl = restampToken(new URL(variantUrl, playlistBase).toString(), candidate.url);
    } catch {
      // keep the raw path
    }
    try {
      const variant = await upstreamText(variantUrl, {
        headers,
        timeoutMs: PROBE_TIMEOUT_MS,
        retries: 0,
      });
      if (variant.status < 200 || variant.status >= 300) {
        return {
          ok: true,
          alive: false,
          latencyMs,
          width: resolution?.width,
          height: resolution?.height,
          note: `variant HTTP ${variant.status}`,
        };
      }
      const variantBase = variant.url ?? variantUrl;
      const variantSegments = parseSegments(variant.body);
      if (variantSegments.length === 0) {
        return {
          ok: true,
          alive: false,
          latencyMs,
          width: resolution?.width,
          height: resolution?.height,
          note: 'variant playlist is empty',
        };
      }
      probeTarget = (() => {
        const last = variantSegments[variantSegments.length - 1] ?? '';
        try {
          return restampToken(new URL(last, variantBase).toString(), candidate.url);
        } catch {
          return last;
        }
      })();
    } catch (error) {
      return {
        ok: true,
        alive: false,
        latencyMs,
        width: resolution?.width,
        height: resolution?.height,
        note: error instanceof Error ? error.message : 'variant unreachable',
      };
    }
  } else if (segments.length === 0) {
    return {
      ok: false,
      alive: false,
      latencyMs,
      width: resolution?.width,
      height: resolution?.height,
      note: 'playlist is empty',
    };
  } else {
    const last = segments[segments.length - 1] ?? '';
    try {
      probeTarget = restampToken(new URL(last, playlistBase).toString(), candidate.url);
    } catch {
      probeTarget = last;
    }
  }

  try {
    const segmentStarted = Date.now();
    const peek = await upstreamPeek(probeTarget, 256 * 1024, {
      headers: candidate.referer
        ? { referer: candidate.referer, ...candidate.headers }
        : candidate.headers,
      timeoutMs: SEGMENT_TIMEOUT_MS,
      retries: 0,
    });
    latencyMs = Date.now() - started;
    const transferMs = Math.max(1, Date.now() - segmentStarted);
    const throughputBps = (peek.head.length * 8_000) / transferMs;
    if (peek.status < 200 || peek.status >= 300) {
      return {
        ok: true,
        alive: false,
        latencyMs,
        width: resolution?.width,
        height: resolution?.height,
        throughputBps,
        note: `segment HTTP ${peek.status}`,
      };
    }
    const alive = looksLikeMedia(peek.head);
    const range = peek.headers['content-range'];
    const rangeTotal = typeof range === 'string' && range.includes('/')
      ? Number(range.slice(range.lastIndexOf('/') + 1))
      : Number.NaN;
    const declared = Number(peek.headers['content-length']);
    const length = Number.isFinite(rangeTotal) && rangeTotal > 0
      ? rangeTotal
      : peek.status === 200 && Number.isFinite(declared) && declared > 0
        ? declared
        : Number.NaN;
    return {
      ok: true,
      alive: alive && !foreignOnly(tracks),
      tracks,
      latencyMs,
      width: resolution?.width,
      height: resolution?.height,
      sizeBytes: Number.isFinite(length) && length > 0 ? length : undefined,
      throughputBps,
      note: alive ? undefined : 'payload is not media',
    };
  } catch (error) {
    return {
      ok: true,
      alive: false,
      latencyMs: Date.now() - started,
      width: resolution?.width,
      height: resolution?.height,
      note: error instanceof Error ? error.message : 'segment unreachable',
    };
  }
}

async function probeMp4(candidate: ProviderSourceCandidate): Promise<Probe> {
  const started = Date.now();
  const headers: Record<string, string> = { ...candidate.headers };
  if (candidate.referer) headers.referer = candidate.referer;

  try {
    const peek = await upstreamPeek(candidate.url, 256 * 1024, {
      headers,
      timeoutMs: SEGMENT_TIMEOUT_MS,
      retries: 0,
    });
    const latencyMs = Date.now() - started;
    const throughputBps = (peek.head.length * 8_000) / Math.max(1, latencyMs);
    if (peek.status < 200 || peek.status >= 300) {
      return { ok: false, alive: false, latencyMs, note: `HTTP ${peek.status}` };
    }

    // A ranged answer reports the size of the *range*, not of the file, so
    // the total is read out of the Content-Range header when there is one.
    // Otherwise the server list would claim every file is 376 bytes long.
    const range = peek.headers['content-range'];
    const rangeTotal =
      typeof range === 'string' && range.includes('/')
        ? Number(range.slice(range.lastIndexOf('/') + 1))
        : Number.NaN;
    const declared = Number(peek.headers['content-length']);
    const length = Number.isFinite(rangeTotal) && rangeTotal > 0
      ? rangeTotal
      : Number.isFinite(declared) && declared > 0
        ? declared
        : Number.NaN;

    return {
      ok: true,
      alive: looksLikeMedia(peek.head),
      latencyMs,
      sizeBytes: Number.isFinite(length) && length > 0 ? length : candidate.sizeBytes,
      throughputBps,
    };
  } catch (error) {
    return {
      ok: false,
      alive: false,
      latencyMs: Date.now() - started,
      note: error instanceof Error ? error.message : 'unreachable',
    };
  }
}

function scoreOf(quality: string, latencyMs: number, alive: boolean, throughputBps = 0): number {
  const weight = QUALITY_WEIGHT[quality] ?? QUALITY_WEIGHT.auto ?? 10;
  if (!alive) return weight - 40;
  // Quality remains the primary sort; measured media throughput distinguishes
  // fast and struggling CDNs inside the same ladder class.
  const throughputBonus = throughputBps > 0
    ? Math.min(6, Math.log2(1 + throughputBps / 1_000_000) * 1.5)
    : 0;
  return weight + throughputBonus - Math.min(latencyMs, 3_000) / 1_000;
}

/* ------------------------------------------------------------------ */
/* Parallelism helper                                                   */
/* ------------------------------------------------------------------ */

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('provider timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/* ------------------------------------------------------------------ */
/* Resolving                                                            */
/* ------------------------------------------------------------------ */

interface Candidate {
  readonly provider: Provider;
  readonly candidate: ProviderSourceCandidate;
}

const RESOLVE_CACHE = new Map<string, { at: number; result: ResolveResult }>();
const RESOLVE_TTL_MS = 30_000;
const RESOLVE_EMPTY_TTL_MS = 8_000;
const LAST_GOOD_TTL_MS = 10 * 60_000;

function cacheKey(query: ProviderQuery, preferred?: string): string {
  return [
    query.kind,
    query.title.toLowerCase(),
    query.year ?? '',
    query.season ?? '',
    query.episode ?? '',
    preferred ?? '',
  ].join('|');
}

function subtitleTracks(candidate: ProviderSourceCandidate, sourceId: string): SubtitleTrack[] {
  return (candidate.subtitles ?? []).map((track, index) => ({
    id: `${sourceId}-sub-${index}`,
    label: track.label ?? track.language.toUpperCase(),
    language: track.language,
    url: `/api/subtitles?s=${encodeURIComponent(sourceId)}&i=${index}`,
    kind: track.kind ?? 'subtitles',
    default: track.default,
  }));
}

function audioTracks(candidate: ProviderSourceCandidate): AudioTrack[] {
  return (candidate.audioTracks ?? []).map((track) => ({
    id: track.id,
    label: track.label,
    language: track.language,
    channels: track.channels,
  }));
}

/** Asks one provider, with a deadline, and reports what happened. */
async function askProvider(
  provider: Provider,
  query: ProviderQuery,
  deadline: number,
): Promise<{ episodes: readonly ProviderEpisode[]; report: ProviderReport } | null> {
  const started = Date.now();
  try {
    const remaining = Math.max(1_000, deadline - Date.now());
    const episodes = await withTimeout(provider.resolve(query), remaining);
    const count = episodes.reduce((sum, episode) => sum + episode.sources.length, 0);
    return {
      episodes,
      report: {
        id: provider.id,
        label: provider.label,
        ok: true,
        sourceCount: count,
        elapsedMs: Date.now() - started,
      },
    };
  } catch (error) {
    return {
      episodes: [],
      report: {
        id: provider.id,
        label: provider.label,
        ok: false,
        sourceCount: 0,
        note: error instanceof Error ? error.message : 'provider failed',
        elapsedMs: Date.now() - started,
      },
    };
  }
}

export interface ResolveOptions {
  /** A provider id to prefer — its sources are boosted, not restricted. */
  readonly preferredProvider?: string;
  /** Skip the cache entirely. */
  readonly fresh?: boolean;
}

export async function resolveEpisode(
  query: ProviderQuery,
  options: ResolveOptions = {},
): Promise<ResolveResult> {
  const key = cacheKey(query, options.preferredProvider);
  const cached = RESOLVE_CACHE.get(key);
  if (!options.fresh && cached) {
    const ttl = cached.result.state === 'ready' ? RESOLVE_TTL_MS : RESOLVE_EMPTY_TTL_MS;
    if (Date.now() - cached.at < ttl) return cached.result;
  }

  const deadline = Date.now() + RESOLVE_BUDGET_MS;
  const providers = loadedProviders()
    .map((entry) => entry.provider)
    .filter((provider) => provider.kinds.includes(query.kind));

  if (providers.length === 0) {
    const result: ResolveResult = {
      state: 'empty',
      sources: [],
      providers: [],
      resolvedAt: Date.now(),
    };
    RESOLVE_CACHE.set(key, { at: Date.now(), result });
    return result;
  }

  const reports: ProviderReport[] = [];
  const lookups = providers.map(async (provider) => {
    const answer = await askProvider(provider, query, deadline);
    if (!answer) return [];
    reports.push(answer.report);
    const candidates: Candidate[] = [];
    for (const episode of answer.episodes) {
      for (const candidate of episode.sources) {
        if (isSafePublicUrl(candidate.url)) candidates.push({ provider, candidate });
      }
    }
    return candidates;
  });

  const probes = await probePool(
    lookups,
    ({ candidate }) => candidate.kind === 'hls' ? probeHls(candidate) : probeMp4(candidate),
    MAX_CONCURRENCY,
    RESOLVE_BUDGET_MS,
    1_500,
  );

  const byId = new Map<string, PlaybackSource>();

  for (const result of probes) {
    if (!result) continue;
    const { entry, probe } = result;
    const { candidate, provider } = entry;
    const tracks = probe.tracks?.length ? probe.tracks : audioTracks(candidate);
    if (foreignOnly(tracks)) continue;

    const id = sourceIdFor(provider.id, candidate.url);
    const measuredQuality = qualityLabel({ width: probe.width, height: probe.height });
    const quality = measuredQuality !== 'auto'
      ? measuredQuality
      : candidate.quality && candidate.quality !== 'auto'
        ? candidate.quality
        : 'auto';

    // The source is stored even when the probe failed: a source that is down
    // right now may come up in a minute, and the player can still try it.
    storeUpstream(id, {
      url: candidate.url,
      kind: candidate.kind,
      referer: candidate.referer,
      headers: candidate.headers,
      subtitles: candidate.subtitles ?? [],
      audioTracks: tracks,
      providerId: provider.id,
      providerLabel: provider.label,
      quality,
      sizeBytes: probe.sizeBytes ?? candidate.sizeBytes,
    });

    approveOrigin(candidate.url);

    const boost = options.preferredProvider === provider.id ? 1 : 0;
    const score = scoreOf(quality, probe.latencyMs, probe.alive, probe.throughputBps) + boost;

    const source: PlaybackSource = {
      id,
      providerId: provider.id,
      // A provider that carries several servers names them on the candidate
      // ("HD · host", "Archive.org · 1080p"); that name is what the server
      // list shows. Otherwise the provider's own label stands.
      providerLabel: candidate.label ?? provider.label,
      kind: candidate.kind,
      quality,
      proxyUrl: proxyUrlFor(id, candidate.kind),
      latencyMs: probe.latencyMs,
      alive: probe.alive,
      // Why it is dead — the upstream answer that made it dead. Shown next
      // to a red dot in the server list, and the fastest way to see a host
      // that started refusing (a rate-limited mint, a rotated domain).
      note: probe.alive ? undefined : probe.note,
      score,
      sizeBytes: probe.sizeBytes ?? candidate.sizeBytes,
      subtitles: subtitleTracks(candidate, id),
      audioTracks: tracks,
    };

    const known = byId.get(id);
    if (!known || (source.score ?? 0) > (known.score ?? 0)) byId.set(id, source);
  }

  const alive = [...byId.values()].filter((source) => source.alive);
  const sources = (alive.length > 0 ? alive : [...byId.values()]).sort(
    (a, b) => Number(englishIndex(b.audioTracks) >= 0) - Number(englishIndex(a.audioTracks) >= 0)
      || (b.score ?? 0) - (a.score ?? 0),
  );

  const state: ResolveState =
    alive.length > 0 ? 'ready' : probes.length > 0 ? 'unknown' : 'empty';

  const result: ResolveResult = {
    state,
    sources,
    providers: reports.slice().sort((a, b) => a.elapsedMs - b.elapsedMs),
    resolvedAt: Date.now(),
  };

  RESOLVE_CACHE.set(key, { at: Date.now(), result });

  // Keep the last good pool around: an empty resolve should not empty the
  // server list the user is looking at.
  if (alive.length === 0) {
    const lastGood = RESOLVE_CACHE.get(`${key}::lastgood`);
    if (lastGood && Date.now() - lastGood.at < LAST_GOOD_TTL_MS) {
      const stale: ResolveResult = {
        ...result,
        state: 'ready',
        sources: lastGood.result.sources.map((source) => ({ ...source, stale: true })),
      };
      RESOLVE_CACHE.set(key, { at: Date.now(), result: stale });
      return stale;
    }
  } else {
    RESOLVE_CACHE.set(`${key}::lastgood`, { at: Date.now(), result });
  }

  return result;
}

/** The providers the app knows about — used by the status route. */
export function providerInventory(): {
  id: string;
  label: string;
  priority: number;
  kinds: readonly MediaKind[];
  source: 'builtin' | 'file';
}[] {
  return loadedProviders().map((entry) => ({
    id: entry.provider.id,
    label: entry.provider.label,
    priority: entry.provider.priority,
    kinds: entry.provider.kinds,
    source: entry.source,
  }));
}
