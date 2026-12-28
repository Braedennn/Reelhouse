// The generic web provider — a scraper driven by configuration.
//
// This is the adapter that lets the app read a site without anyone writing
// TypeScript for it. A provider is described by a handful of regular
// expressions:
//
//   searchUrl     where to look for the title        ("/search?q={query}")
//   searchPattern what a result link looks like      ("/watch/[^\"']+")
//   episodePattern how a link states its episode     ("s(\\d+)e(\\d+)")
//   mediaPattern  where the media URL hides           ("https?://[^\"']+\\.m3u8")
//   qualityPattern how the page states the quality   ("(\\d{3,4})p")
//
// The expressions are applied to real pages, so they have to be written
// against the site in question — but everything else (resolution, the proxy,
// health probing, failover, the player) is already handled.
//
// The adapter walks a small, bounded graph:
//
//   search page ──▶ candidate pages ──▶ episode pages ──▶ media
//
// Every step has a deadline, so a site that never answers costs time, not
// the watch page.

import { upstreamText } from '@/lib/server/upstream';
import { titleVariants } from '@/lib/server/title-match';
import type {
  MediaKind,
  Provider,
  ProviderEpisode,
  ProviderQuery,
  ProviderSourceCandidate,
  ProviderSubtitle,
} from '@/lib/server/providers/types';

export interface WebProviderConfig {
  readonly id: string;
  readonly label: string;
  readonly priority?: number;
  readonly kinds?: readonly MediaKind[];
  /** The site's root. Relative links resolve against it. */
  readonly baseUrl: string;
  /** The Referer the site expects on its own pages. */
  readonly referer?: string;
  readonly headers?: Record<string, string>;
  /** Search template. `{query}` and `{year}` are substituted. */
  readonly searchUrl?: string;
  /** Regex; capture group 1 is a result link (absolute or relative). */
  readonly searchPattern?: string;
  /**
   * Regex; capture groups 1 and 2 are the season and episode number, as they
   * appear in the link.
   */
  readonly episodePattern?: string;
  /** Regex; capture group 1 is the media URL. Defaults to a generic sweep. */
  readonly mediaPattern?: string;
  /** Regex; capture group 1 is a subtitle URL. Defaults to a generic sweep. */
  readonly subtitlePattern?: string;
  /** Regex; capture group 1 is the height (e.g. "1080"). */
  readonly qualityPattern?: string;
  /** Maps a height found on the page to a quality label. */
  readonly qualityMap?: Record<string, string>;
  /** How many candidate pages to open at most. */
  readonly maxCandidates?: number;
  /** How many candidate pages to open while hunting for one episode. */
  readonly maxEpisodeHunts?: number;
}

const PAGE_TIMEOUT_MS = 8_000;

const DEFAULT_MEDIA = /https?:\/\/[^\s"'<>\\)]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>\\)]*)?/gi;
const DEFAULT_SUBTITLE = /https?:\/\/[^\s"'<>\\)]+?\.(?:vtt|srt)(?:\?[^\s"'<>\\)]*)?/gi;

function compile(pattern: string | undefined, fallback?: RegExp): RegExp | null {
  if (!pattern) return fallback ?? null;
  try {
    return new RegExp(pattern, 'gi');
  } catch {
    return fallback ?? null;
  }
}

function absolute(candidate: string, base: string): string | null {
  try {
    return new URL(candidate, base).toString();
  } catch {
    return null;
  }
}

function hasOrigin(candidate: string, origin: string): boolean {
  try {
    return new URL(candidate).origin === origin;
  } catch {
    return false;
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&/g, '&')
    .replace(/"/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/&nbsp;/g, ' ');
}

export function createWebProvider(config: WebProviderConfig): Provider {
  const kinds = config.kinds ?? (['movie', 'tv'] as const);
  const referer = config.referer ?? `${config.baseUrl.replace(/\/$/, '')}/`;
  const maxCandidates = config.maxCandidates ?? 6;
  const maxEpisodeHunts = config.maxEpisodeHunts ?? 12;

  const searchPattern = compile(config.searchPattern, /href=["']([^"'#?]+)["']/gi);
  const episodePattern = compile(config.episodePattern);
  const mediaPattern = compile(config.mediaPattern, DEFAULT_MEDIA);
  const subtitlePattern = compile(config.subtitlePattern, DEFAULT_SUBTITLE);
  const qualityPattern = compile(config.qualityPattern);

  let origin = '';
  try {
    origin = new URL(config.baseUrl).origin;
  } catch {
    origin = config.baseUrl;
  }

  async function fetchPage(url: string): Promise<string | null> {
    try {
      const response = await upstreamText(url, {
        headers: {
          accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          referer,
          origin,
          ...config.headers,
        },
        timeoutMs: PAGE_TIMEOUT_MS,
        retries: 0,
      });
      if (response.status < 200 || response.status >= 300) return null;
      return response.body;
    } catch {
      return null;
    }
  }

  function findLinks(body: string, base: string): string[] {
    const pattern = searchPattern ? new RegExp(searchPattern.source, 'gi') : null;
    if (!pattern) return [];
    const found: string[] = [];
    const seen = new Set<string>();
    for (const match of body.matchAll(pattern)) {
      const raw = decodeEntities(match[1] ?? match[0] ?? '');
      if (!raw) continue;
      const resolved = absolute(raw, base);
      if (!resolved) continue;
      if (!hasOrigin(resolved, origin)) continue;
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      found.push(resolved);
      if (found.length >= maxCandidates * 4) break;
    }
    return found;
  }

  /** The (season, episode) a link claims, if it claims one. */
  function episodeOf(link: string): { season: number; episode: number } | null {
    if (!episodePattern) return null;
    const pattern = new RegExp(episodePattern.source, 'i');
    const match = pattern.exec(link);
    if (!match) return null;
    const season = Number(match[1]);
    const episode = Number(match[2]);
    if (!Number.isFinite(season) || !Number.isFinite(episode)) return null;
    return { season, episode };
  }

  function qualityFrom(body: string, mediaUrl: string): string {
    if (qualityPattern) {
      const pattern = new RegExp(qualityPattern.source, 'i');
      const match = pattern.exec(body);
      const raw = match?.[1];
      if (raw) {
        const mapped = config.qualityMap?.[raw] ?? config.qualityMap?.[raw.toLowerCase()];
        if (mapped) return mapped;
        const height = Number(raw);
        if (Number.isFinite(height) && height >= 240 && height <= 4320) return `${height}p`;
      }
    }
    // Fall back to a height mentioned anywhere in the media path.
    const fromUrl = mediaUrl.match(/(\d{3,4})p?[\/_.-]/);
    if (fromUrl?.[1]) return `${fromUrl[1]}p`;
    return 'auto';
  }

  function subtitlesFrom(body: string, pageUrl: string): ProviderSubtitle[] {
    const pattern = subtitlePattern ? new RegExp(subtitlePattern.source, 'gi') : null;
    const tracks: ProviderSubtitle[] = [];
    const seen = new Set<string>();
    if (!pattern) return tracks;
    for (const match of body.matchAll(pattern)) {
      const raw = decodeEntities(match[1] ?? match[0] ?? '');
      const resolved = absolute(raw, pageUrl);
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      const language = resolved.match(/\/([a-z]{2,3})[_\-][^/.]*\.(?:vtt|srt)/i)?.[1]?.toLowerCase();
      tracks.push({
        url: resolved,
        language: language ?? 'und',
        label: language ? language.toUpperCase() : 'Subtitles',
        kind: 'subtitles',
      });
      if (tracks.length >= 12) break;
    }
    return tracks;
  }

  function mediaFrom(body: string, pageUrl: string): { url: string; kind: 'hls' | 'mp4' }[] {
    const pattern = mediaPattern ? new RegExp(mediaPattern.source, 'gi') : null;
    const found: { url: string; kind: 'hls' | 'mp4' }[] = [];
    const seen = new Set<string>();
    if (!pattern) return found;
    for (const match of body.matchAll(pattern)) {
      const raw = decodeEntities(match[1] ?? match[0] ?? '');
      const resolved = absolute(raw.trim().replace(/\\u002F/gi, '/'), pageUrl);
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      const kind: 'hls' | 'mp4' = /\.m3u8(\?|$)/i.test(resolved) ? 'hls' : 'mp4';
      found.push({ url: resolved, kind });
      if (found.length >= 12) break;
    }
    return found;
  }

  function sourcesFrom(pageUrl: string, body: string): ProviderSourceCandidate[] {
    const media = mediaFrom(body, pageUrl);
    if (media.length === 0) return [];
    const subtitles = subtitlesFrom(body, pageUrl);
    return media.map((entry) => ({
      url: entry.url,
      kind: entry.kind,
      quality: qualityFrom(body, entry.url),
      referer,
      headers: config.headers,
      subtitles,
    }));
  }

  /**
   * Finds the page that carries the requested episode.
   *
   * A site files an episode either as its own page ("/watch/show-s01e02") or
   * as a link inside a season page. Both are handled: the first is a direct
   * hit, the second is a second pass over the season page's links.
   */
  async function findEpisodePage(
    links: readonly string[],
    season: number,
    episode: number,
  ): Promise<{ url: string; body: string } | null> {
    const withEpisode = links.map((link) => ({ link, numbers: episodeOf(link) }));
    const exact = withEpisode.find(
      (entry) =>
        entry.numbers && entry.numbers.season === season && entry.numbers.episode === episode,
    );
    if (exact) {
      const body = await fetchPage(exact.link);
      if (body) return { url: exact.link, body };
    }

    // A season page: open it and read the episode links out of it.
    const seasonPages = withEpisode.filter(
      (entry) => !entry.numbers || entry.numbers.season === season,
    );
    let hunted = 0;
    for (const entry of seasonPages) {
      if (hunted >= maxEpisodeHunts) break;
      hunted += 1;
      const body = await fetchPage(entry.link);
      if (!body) continue;
      const innerLinks = findLinks(body, entry.link).filter((link) => {
        const numbers = episodeOf(link);
        return numbers && numbers.season === season && numbers.episode === episode;
      });
      for (const inner of innerLinks) {
        const innerBody = await fetchPage(inner);
        if (innerBody) return { url: inner, body: innerBody };
      }
    }
    return null;
  }

  return {
    id: config.id,
    label: config.label,
    priority: config.priority ?? 20,
    kinds,

    async resolve(query: ProviderQuery): Promise<readonly ProviderEpisode[]> {
      if (!kinds.includes(query.kind)) return [];
      if (!config.searchUrl) return [];

      const episodes: ProviderEpisode[] = [];
      const variants = titleVariants(query.title).slice(0, 3);

      for (const variant of variants) {
        const searchTarget = config.searchUrl
          .replace(/\{query\}/g, encodeURIComponent(variant))
          .replace(/\{year\}/g, String(query.year ?? ''));
        const searchPage = absolute(searchTarget, config.baseUrl);
        if (!searchPage) continue;

        const body = await fetchPage(searchPage);
        if (!body) continue;

        const links = findLinks(body, searchPage);
        if (links.length === 0) continue;

        if (query.kind === 'tv' && query.season !== undefined && query.episode !== undefined) {
          const found = await findEpisodePage(links, query.season, query.episode);
          if (!found) continue;
          const sources = sourcesFrom(found.url, found.body);
          if (sources.length === 0) continue;
          episodes.push({
            providerId: config.id,
            providerEpisodeId: found.url,
            seasonNumber: query.season,
            episodeNumber: query.episode,
            title: query.episodeTitle,
            sources,
          });
          return episodes;
        }

        // A movie (or a series without a specific episode): take the first
        // candidate page that actually yields media.
        for (const link of links.slice(0, maxCandidates)) {
          const pageBody = await fetchPage(link);
          if (!pageBody) continue;
          const sources = sourcesFrom(link, pageBody);
          if (sources.length === 0) continue;
          episodes.push({
            providerId: config.id,
            providerEpisodeId: link,
            seasonNumber: query.kind === 'tv' ? (query.season ?? 1) : 0,
            episodeNumber: query.kind === 'tv' ? (query.episode ?? 1) : 0,
            title: query.episodeTitle,
            sources,
          });
          break;
        }
        if (episodes.length > 0) return episodes;
      }

      return episodes;
    },
  };
}
