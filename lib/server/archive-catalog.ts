// The Archive side of the catalog.
//
// The Internet Archive is a public, keyless library of freely distributable
// films and television. It gives the app shelves that are real, playable and
// free of any key — and it gives the search something to find that the
// commercial film database does not carry.
//
// Archive entries live under their own id prefix ("ia:<identifier>") because
// they are not film-database entries and must never be confused with one.

import {
  COLLECTIONS,
  itemMetadata,
  normalizeDoc,
  normalizeItem,
  parseRuntime,
  posterUrl as archivePosterUrl,
  search,
} from '@/lib/server/archive';
import { buildSeries, thumbnailUrl } from '@/lib/server/archive-episodes';
import { cachedValue } from '@/lib/server/cache';
import { archiveId } from '@/lib/server/providers/archive';
import type { Episode, MediaSummary, Season, TitleDetails } from '@/lib/types';

const LIST_TTL_MS = 10 * 60_000;
const ITEM_TTL_MS = 30 * 60_000;

/** Runtime in minutes, which is how the app shows it. */
function minutes(runtime: string | undefined): number | undefined {
  const seconds = parseRuntime(runtime);
  if (seconds === undefined || seconds <= 0) return undefined;
  return Math.round(seconds / 60);
}

function summaryFromDoc(doc: Parameters<typeof normalizeDoc>[0]): MediaSummary {
  const item = normalizeDoc(doc);
  return {
    id: archiveId(item.identifier),
    kind: 'movie',
    title: item.title,
    overview: undefined,
    poster: archivePosterUrl(item.identifier),
    backdrop: null,
    logo: null,
    year: item.year,
    rating: undefined,
    runtime: minutes(item.runtime),
    genres: item.genres.slice(0, 4),
  };
}

/** One shelf of Archive titles. */
async function shelf(query: string, rows = 30): Promise<MediaSummary[]> {
  const result = await search({ query, rows, sort: '-downloads' });
  return result.docs.map(summaryFromDoc);
}

/**
 * The shelves the home page shows.
 *
 * A shelf that cannot be fetched is empty rather than fatal: the rest of the
 * home page is still worth showing.
 *
 * Items with no year at all are dropped. The Archive has plenty of uploads
 * whose title is a username and whose metadata is empty, and they sort to the
 * top of a downloads-ordered shelf. A film without a date is not a film the
 * app can present.
 */
export async function archiveShelves(): Promise<{
  publicDomain: MediaSummary[];
  classicTv: MediaSummary[];
}> {
  const [features, classic] = await Promise.all([
    cachedValue(`archive:shelf:${COLLECTIONS[0]?.id ?? 'feature_films'}`, { ttlMs: LIST_TTL_MS }, () =>
      shelf(COLLECTIONS[0]?.query ?? 'mediatype:movies AND collection:feature_films'),
    ).catch(() => [] as MediaSummary[]),
    cachedValue(`archive:shelf:${COLLECTIONS[1]?.id ?? 'classic_tv'}`, { ttlMs: LIST_TTL_MS }, () =>
      shelf(COLLECTIONS[1]?.query ?? 'mediatype:movies AND collection:(classic_tv*)'),
    ).catch(() => [] as MediaSummary[]),
  ]);

  const dated = (items: MediaSummary[]) => items.filter((item) => item.year !== undefined);

  return { publicDomain: dated(features), classicTv: dated(classic) };
}

/** Archive titles that match a search. */
export async function archiveSearchResults(query: string): Promise<MediaSummary[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const lucene = trimmed.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!lucene) return [];

  const base = `mediatype:movies AND title:"${lucene}"`;
  // Public-domain titles first; the wider search only runs if that finds
  // nothing, so a search never comes up empty for a film that is there.
  const queries = [`${base} AND licenseurl:(*publicdomain*)`, base];

  for (const searchQuery of queries) {
    const results = await cachedValue(
      `archive:search:${searchQuery.toLowerCase()}`,
      { ttlMs: LIST_TTL_MS },
      async () => {
        const result = await search({
          query: searchQuery,
          rows: 12,
          sort: '-downloads',
        });
        return result.docs.map(summaryFromDoc);
      },
    ).catch(() => [] as MediaSummary[]);

    if (results.length > 0) return results;
  }

  return [];
}

/**
 * The detail record for one Archive item.
 *
 * The item's own files decide what it is: one video is a film, several are a
 * series, and the episode list is read out of the file names.
 */
export async function archiveTitleDetails(id: string): Promise<TitleDetails> {
  const identifier = id.startsWith('ia:') ? id.slice(3) : id;

  const item = await cachedValue(`archive:item:${identifier}`, { ttlMs: ITEM_TTL_MS }, async () =>
    normalizeItem(identifier, await itemMetadata(identifier)),
  );

  const series = buildSeries(item.title, item.files);

  const episodes: Record<number, Episode[]> = {};
  for (const entry of series.episodes) {
    const list = episodes[entry.season] ?? [];
    list.push({
      id: entry.number,
      seasonNumber: entry.season,
      episodeNumber: entry.number,
      title: entry.title,
      overview: undefined,
      still: thumbnailUrl(identifier, entry) ?? null,
      runtime: entry.duration ? Math.round(entry.duration / 60) : undefined,
      airDate: undefined,
      rating: undefined,
    });
    episodes[entry.season] = list;
  }

  const seasons: Season[] = series.seasons.map((number) => ({
    id: number,
    number,
    name: `Season ${number}`,
    episodeCount: episodes[number]?.length ?? 0,
    poster: null,
    overview: undefined,
  }));

  const media: MediaSummary = {
    id: archiveId(identifier),
    kind: series.isSeries ? 'tv' : 'movie',
    title: item.title,
    overview: item.description,
    poster: archivePosterUrl(identifier),
    backdrop: null,
    logo: null,
    year: item.year,
    rating: undefined,
    // The item's own runtime field is often missing; the video file knows
    // its own length, and that is the same number.
    runtime:
      minutes(item.runtime) ??
      (series.episodes[0]?.duration
        ? Math.round(series.episodes[0].duration / 60)
        : undefined),
    genres: item.genres.slice(0, 4),
  };

  return {
    media,
    tagline: undefined,
    status: undefined,
    homepage: undefined,
    cast: item.creators.map((name, index) => ({ id: index + 1, name })),
    crew: [],
    trailer: undefined,
    seasons,
    episodes,
    similar: [],
    recommendations: [],
    keywords: item.subjects,
  };
}
