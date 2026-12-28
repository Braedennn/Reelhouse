// The static-map provider.
//
// The simplest provider there is: a JSON file that maps titles and episodes
// to media URLs. No scraping, no guessing — whatever is written in the file
// is what the app plays.
//
// This is the provider that makes the app useful on day one. Everything else
// in the resolver (health probing, quality ladders, failover, the proxy) works
// exactly the same whether the URL came from a hand-written map or from a
// scrape.

import { normalizeTitle } from '@/lib/server/title-match';
import type {
  MediaKind,
  Provider,
  ProviderEpisode,
  ProviderQuery,
  ProviderSourceCandidate,
} from '@/lib/server/providers/types';

export interface StaticSourceConfig {
  readonly url: string;
  readonly kind?: 'hls' | 'mp4';
  readonly quality?: string;
  readonly referer?: string;
  readonly headers?: Record<string, string>;
  readonly subtitles?: readonly {
    readonly url: string;
    readonly language: string;
    readonly label?: string;
    readonly kind?: 'subtitles' | 'captions';
    readonly default?: boolean;
  }[];
  readonly sizeBytes?: number;
  readonly label?: string;
}

export interface StaticProviderConfig {
  readonly id: string;
  readonly label: string;
  readonly priority?: number;
  readonly kinds?: readonly MediaKind[];
  readonly referer?: string;
  readonly headers?: Record<string, string>;
  /** IMDb id → sources. A movie, keyed exactly. */
  readonly moviesById?: Record<string, readonly StaticSourceConfig[]>;
  /** title → sources. A movie. */
  readonly movies?: Record<string, readonly StaticSourceConfig[]>;
  /** IMDb id → season → episode → sources. A series, keyed exactly. */
  readonly seriesById?: Record<
    string,
    Record<string, Record<string, readonly StaticSourceConfig[]>>
  >;
  /** title → season → episode → sources. A series. */
  readonly series?: Record<
    string,
    Record<string, Record<string, readonly StaticSourceConfig[]>>
  >;
}

function titleKeys(title: string): string[] {
  return [normalizeTitle(title)];
}

function lookupTitle<T>(
  table: Record<string, T> | undefined,
  title: string,
  alternate?: string,
): T | undefined {
  if (!table) return undefined;
  const candidates = alternate
    ? [...titleKeys(title), ...titleKeys(alternate)]
    : titleKeys(title);
  for (const key of candidates) {
    const hit = table[key];
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/**
 * Looks a title up by IMDb id first, then by name.
 *
 * A provider that files its entries under "tt1375666" is matched exactly; one
 * that files them under a name falls back to the normalised name, which is
 * still how most of them work.
 */
function lookupTitleOrId<T>(
  byId: Record<string, T> | undefined,
  byName: Record<string, T> | undefined,
  query: ProviderQuery,
): T | undefined {
  if (query.id && byId) {
    const hit = byId[query.id.toLowerCase()] ?? byId[query.id];
    if (hit !== undefined) return hit;
  }
  return lookupTitle(byName, query.title, query.originalTitle);
}

function toCandidate(
  source: StaticSourceConfig,
  fallback: { referer?: string; headers?: Record<string, string> },
): ProviderSourceCandidate {
  return {
    url: source.url,
    kind: source.kind ?? (/\.m3u8(\?|$)/i.test(source.url) ? 'hls' : 'mp4'),
    quality: source.quality ?? 'auto',
    referer: source.referer ?? fallback.referer,
    headers: { ...fallback.headers, ...source.headers },
    subtitles: source.subtitles ?? [],
    sizeBytes: source.sizeBytes,
    label: source.label,
  };
}

export function createStaticProvider(config: StaticProviderConfig): Provider {
  const kinds = config.kinds ?? (['movie', 'tv'] as const);
  const fallback = { referer: config.referer, headers: config.headers };

  return {
    id: config.id,
    label: config.label,
    priority: config.priority ?? 50,
    kinds,

    async resolve(query: ProviderQuery): Promise<readonly ProviderEpisode[]> {
      if (!kinds.includes(query.kind)) return [];

      if (query.kind === 'movie') {
        const sources = lookupTitleOrId(config.moviesById, config.movies, query);
        if (!sources || sources.length === 0) return [];
        return [
          {
            providerId: config.id,
            providerEpisodeId: `movie:${query.id ?? normalizeTitle(query.title)}`,
            seasonNumber: 0,
            episodeNumber: 0,
            sources: sources.map((source) => toCandidate(source, fallback)),
          },
        ];
      }

      const seasons = lookupTitleOrId(config.seriesById, config.series, query);
      if (!seasons) return [];

      const seasonNumber = String(query.season ?? 1);
      const episodes = seasons[seasonNumber];
      if (!episodes) return [];

      const episodeNumber = String(query.episode ?? 1);
      const sources = episodes[episodeNumber];
      if (!sources || sources.length === 0) return [];

      return [
        {
          providerId: config.id,
          providerEpisodeId: `tv:${normalizeTitle(query.title)}:${seasonNumber}:${episodeNumber}`,
          seasonNumber: Number(seasonNumber),
          episodeNumber: Number(episodeNumber),
          sources: sources.map((source) => toCandidate(source, fallback)),
        },
      ];
    },
  };
}
