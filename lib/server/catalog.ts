// The catalog client.
//
// Cinemeta is Stremio's public metadata service. It needs no API key, no
// signup and no justification — a URL is a URL — and it answers with more
// than the film database did: posters, backdrops, logos, synopses, cast,
// directors, writers, runtime, IMDb ratings, IMDb ids, YouTube trailer ids,
// and for a series every episode with its own still and synopsis.
//
// Ids here are IMDb ids ("tt1375666"), not integers. That is deliberate and
// it is a win twice over: it is the same key a provider is most likely to
// file things under, so the resolver can match on it directly, and it is the
// id the user recognises from the site they asked about.
//
// Everything is cached in memory with a TTL. The app runs for hours inside
// Electron; without a cache, every scroll of the home page would be a burst
// of identical upstream requests. A stale answer is served instantly while
// the fresh one is fetched in the background.

import { upstreamText } from '@/lib/server/upstream';
import {
  archiveShelves,
  archiveTitleDetails,
  archiveSearchResults,
} from '@/lib/server/archive-catalog';
import type {
  CastMember,
  CrewMember,
  Episode,
  MediaKind,
  MediaSummary,
  Season,
  TitleDetails,
  Trailer,
} from '@/lib/types';

const BASE = 'https://v3-cinemeta.strem.io';

/** How long an answer stays fresh. */
const TTL_MS = 10 * 60_000;
/** How long a stale answer may still be served while it refreshes. */
const STALE_MS = 24 * 60 * 60_000;

interface CacheEntry {
  at: number;
  value: unknown;
  refreshing?: boolean;
}

const CACHE = new Map<string, CacheEntry>();
const INFLIGHT = new Map<string, Promise<unknown>>();

/** Cinemeta calls television "series"; the app calls it "tv". */
export function toCinemetaKind(kind: MediaKind): 'movie' | 'series' {
  return kind === 'tv' ? 'series' : 'movie';
}

export function fromCinemetaKind(kind: string): MediaKind {
  return kind === 'series' ? 'tv' : 'movie';
}

async function cinemetaFetch<T>(path: string): Promise<T> {
  const url = `${BASE}${path}`;
  const response = await upstreamText(url, {
    headers: { accept: 'application/json' },
    timeoutMs: 12_000,
    retries: 1,
  });

  if (response.status === 404) {
    throw new Error('No such title.');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Catalog responded ${response.status}`);
  }
  return JSON.parse(response.body) as T;
}

/**
 * A cached read.
 *
 * Fresh answers are returned directly. A stale answer is returned immediately
 * and refreshed in the background — the page paints on old data and updates
 * when the new data lands.
 */
async function cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const hit = CACHE.get(key);
  const now = Date.now();

  if (hit) {
    const age = now - hit.at;
    if (age < TTL_MS) return hit.value as T;
    if (age < STALE_MS) {
      if (!hit.refreshing) {
        hit.refreshing = true;
        void loader()
          .then((fresh) => {
            CACHE.set(key, { at: Date.now(), value: fresh });
          })
          .catch(() => {
            const entry = CACHE.get(key);
            if (entry) entry.refreshing = false;
          });
      }
      return hit.value as T;
    }
  }

  const pending = INFLIGHT.get(key);
  if (pending) return pending as Promise<T>;

  const promise = loader()
    .then((value) => {
      CACHE.set(key, { at: Date.now(), value });
      INFLIGHT.delete(key);
      return value;
    })
    .catch((error) => {
      INFLIGHT.delete(key);
      throw error;
    });

  INFLIGHT.set(key, promise);
  return promise;
}

/* ------------------------------------------------------------------ */
/* Normalisation                                                        */
/* ------------------------------------------------------------------ */

interface CinemetaTrailer {
  source?: string;
  type?: string;
}

interface CinemetaTrailerStream {
  title?: string;
  ytId?: string;
}

interface CinemetaVideo {
  id?: string;
  name?: string;
  title?: string;
  season?: number;
  number?: number;
  episode?: number;
  overview?: string;
  description?: string;
  thumbnail?: string;
  rating?: string;
  firstAired?: string;
  released?: string;
  released_ts?: number;
}

interface CinemetaMeta {
  id?: string;
  imdb_id?: string;
  type?: string;
  name?: string;
  description?: string;
  cast?: string[];
  director?: string[];
  writer?: string[];
  genre?: string[];
  genres?: string[];
  imdbRating?: string;
  released?: string;
  releaseInfo?: string;
  year?: string;
  runtime?: string;
  status?: string;
  poster?: string;
  background?: string;
  logo?: string;
  trailers?: CinemetaTrailer[];
  trailerStreams?: CinemetaTrailerStream[];
  videos?: CinemetaVideo[];
  awards?: string;
  country?: string;
  moviedb_id?: number;
  tvdb_id?: number;
}

/** "107 min" → 107. */
function parseRuntime(value?: string): number | undefined {
  if (!value) return undefined;
  const match = value.match(/(\d+)/);
  if (!match?.[1]) return undefined;
  const minutes = Number(match[1]);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : undefined;
}

/** "2026" or "2008–2013" — the year a title starts, for a shelf's label. */
function parseYear(value?: string): number | undefined {
  if (!value) return undefined;
  const match = value.match(/(19|20)\d{2}/);
  if (!match) return undefined;
  const year = Number(match[0]);
  return Number.isFinite(year) ? year : undefined;
}

/** The last year of a "2008–2013" range, for sorting new releases. */
function parseEndYear(value?: string): number | undefined {
  if (!value) return undefined;
  const years = value.match(/(19|20)\d{2}/g);
  if (!years || years.length === 0) return undefined;
  const last = years[years.length - 1];
  if (!last) return undefined;
  const year = Number(last);
  return Number.isFinite(year) ? year : undefined;
}

function normalizeRating(value?: string): number | undefined {
  if (!value) return undefined;
  const rating = Number(value);
  return Number.isFinite(rating) && rating > 0 ? rating : undefined;
}

function idOf(meta: CinemetaMeta): string | null {
  const id = meta.imdb_id ?? meta.id;
  if (!id || !/^tt\d+$/.test(id)) return null;
  return id;
}

export function normalizeMeta(meta: CinemetaMeta, fallbackKind?: MediaKind): MediaSummary | null {
  const id = idOf(meta);
  if (!id) return null;

  const kind: MediaKind = meta.type === 'series' ? 'tv' : meta.type === 'movie' ? 'movie' : (fallbackKind ?? 'movie');

  // A range ("2008–2013") reads better as its start year on a poster.
  const year = parseYear(meta.releaseInfo ?? meta.year) ?? parseEndYear(meta.releaseInfo ?? meta.year);

  return {
    id,
    kind,
    title: meta.name ?? 'Untitled',
    overview: meta.description,
    poster: meta.poster ?? null,
    backdrop: meta.background ?? null,
    logo: meta.logo ?? null,
    year,
    rating: normalizeRating(meta.imdbRating),
    runtime: parseRuntime(meta.runtime),
    genres: meta.genres ?? meta.genre ?? [],
    tagline: meta.awards,
  };
}

function pickTrailer(meta: CinemetaMeta): Trailer | undefined {
  const fromStreams = (meta.trailerStreams ?? [])
    .filter((entry) => entry.ytId)
    .map((entry) => ({ key: entry.ytId as string, site: 'YouTube', name: entry.title ?? 'Trailer', type: 'Trailer' }));
  if (fromStreams.length > 0) return fromStreams[0];

  const fromTrailers = (meta.trailers ?? [])
    .filter((entry) => entry.source)
    .map((entry) => ({ key: entry.source as string, site: 'YouTube', name: 'Trailer', type: entry.type ?? 'Trailer' }));
  if (fromTrailers.length > 0) return fromTrailers[0];

  return undefined;
}

function normalizeCast(meta: CinemetaMeta): CastMember[] {
  return (meta.cast ?? []).slice(0, 24).map((name, index) => ({
    // Cinemeta gives names only; a stable id keeps React's keys stable.
    id: index + 1,
    name,
  }));
}

function normalizeCrew(meta: CinemetaMeta): CrewMember[] {
  const crew: CrewMember[] = [];
  let id = 1;
  for (const name of meta.director ?? []) {
    crew.push({ id: id++, name, job: 'Director', department: 'Directing' });
  }
  for (const name of (meta.writer ?? []).slice(0, 6)) {
    crew.push({ id: id++, name, job: 'Writer', department: 'Writing' });
  }
  return crew.slice(0, 12);
}

function normalizeEpisodes(videos?: CinemetaVideo[]): Record<number, readonly Episode[]> {
  const episodes: Record<number, Episode[]> = {};

  for (const video of videos ?? []) {
    const season = video.season;
    const number = video.number ?? video.episode;
    if (typeof season !== 'number' || typeof number !== 'number') continue;
    if (season <= 0 || number <= 0) continue;

    const list = episodes[season] ?? [];
    list.push({
      // Cinemeta's own id ("tt0903747:1:1") is already unique per episode.
      id: number,
      seasonNumber: season,
      episodeNumber: number,
      title: video.name ?? video.title ?? `Episode ${number}`,
      overview: video.overview ?? video.description,
      still: video.thumbnail ?? null,
      runtime: undefined,
      airDate: video.released ?? video.firstAired,
      rating: normalizeRating(video.rating),
    });
    episodes[season] = list;
  }

  // A season read out of order still displays in order.
  for (const list of Object.values(episodes)) {
    list.sort((a, b) => a.episodeNumber - b.episodeNumber);
  }

  return episodes;
}

function seasonsFrom(episodes: Readonly<Record<number, readonly Episode[]>>): Season[] {
  return Object.keys(episodes)
    .map((key) => Number(key))
    .sort((a, b) => a - b)
    .map((number) => {
      const list = episodes[number] ?? [];
      return {
        id: number,
        number,
        name: `Season ${number}`,
        episodeCount: list.length,
        poster: null,
        overview: undefined,
      };
    });
}

/* ------------------------------------------------------------------ */
/* Public reads                                                         */
/* ------------------------------------------------------------------ */

/**
 * Cinemeta's built-in catalog ids. These are not genres — a URL has to pick
 * one of them, and a genre filter rides on top.
 */
const CATALOG_IDS = ['top', 'popular', 'imdbRating', 'year'] as const;

/** Genres worth a chip on the browse page. */
export const CATALOG_GENRES = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Family',
  'Fantasy',
  'Horror',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Thriller',
  'War',
] as const;

function toRow(metas: readonly CinemetaMeta[], fallbackKind: MediaKind): MediaSummary[] {
  return metas
    .map((meta) => normalizeMeta(meta, fallbackKind))
    .filter((entry): entry is MediaSummary => entry !== null);
}

/**
 * Composes a Cinemeta catalog path.
 *
 * The shape is `/catalog/{kind}/{catalogId}.json`, with filters joined by `&`
 * in a trailing segment: `/catalog/movie/top/genre=Comedy&skip=100.json`.
 * A built-in catalog id is never mistaken for a genre — that was the 308.
 */
function catalogPath(
  kind: MediaKind,
  catalogId: string,
  options: { genre?: string; skip?: number } = {},
): string {
  const cinemetaKind = toCinemetaKind(kind);
  const filters: string[] = [];
  if (options.genre && !CATALOG_IDS.includes(options.genre as (typeof CATALOG_IDS)[number])) {
    filters.push(`genre=${encodeURIComponent(options.genre)}`);
  }
  if (options.skip && options.skip > 0) {
    filters.push(`skip=${options.skip}`);
  }
  if (filters.length === 0) return `/catalog/${cinemetaKind}/${catalogId}.json`;
  return `/catalog/${cinemetaKind}/${catalogId}/${filters.join('&')}.json`;
}

async function catalogPage(
  kind: MediaKind,
  catalogId: string,
  options: { genre?: string; skip?: number } = {},
): Promise<MediaSummary[]> {
  const path = catalogPath(kind, catalogId, options);
  return cached(`catalog:${kind}:${path}`, async () => {
    const payload = await cinemetaFetch<{ metas?: CinemetaMeta[] }>(path);
    return toRow(payload.metas ?? [], kind);
  });
}

/** The catalog ids the home page shelves are built from. */
export function catalogIds(): readonly string[] {
  return CATALOG_IDS;
}

/** Genres worth a chip on the browse page. */
export function catalogGenres(): readonly string[] {
  return CATALOG_GENRES;
}

export interface CatalogHome {
  readonly hero: readonly MediaSummary[];
  readonly trending: readonly MediaSummary[];
  readonly trendingWeekly?: readonly MediaSummary[];
  readonly popularMovies: readonly MediaSummary[];
  readonly popularShows: readonly MediaSummary[];
  readonly topRatedMovies: readonly MediaSummary[];
  readonly topRatedShows: readonly MediaSummary[];
  readonly nowPlaying?: readonly MediaSummary[];
  readonly comingSoon?: readonly MediaSummary[];
  readonly newMovies?: readonly MediaSummary[];
  readonly newShows?: readonly MediaSummary[];
  /** Public-domain features from the Internet Archive. */
  readonly publicDomain?: readonly MediaSummary[];
  /** Complete classic series from the Internet Archive. */
  readonly classicTv?: readonly MediaSummary[];
  readonly genres: readonly { id: number; name: string }[];
}

export async function home(): Promise<CatalogHome> {
  return cached('home', async () => {
    // A shelf that fails is reported, not hidden: an empty home page with no
    // explanation is exactly the bug this used to be.
    const shelf = async (kind: MediaKind, catalogId: string) => {
      try {
        return await catalogPage(kind, catalogId);
      } catch (error) {
        console.error(`[catalog] ${kind}/${catalogId} failed:`, error instanceof Error ? error.message : error);
        return [];
      }
    };

    const [movieTop, moviePopular, movieRated, movieYear, seriesTop, seriesPopular, seriesRated, seriesYear] =
      await Promise.all([
        shelf('movie', 'top'),
        shelf('movie', 'popular'),
        shelf('movie', 'imdbRating'),
        shelf('movie', 'year'),
        shelf('tv', 'top'),
        shelf('tv', 'popular'),
        shelf('tv', 'imdbRating'),
        shelf('tv', 'year'),
      ]);

    // The Archive's shelves are a separate service; their failure must not
    // take the rest of the home page down with them.
    const archive = await archiveShelves().catch(() => ({
      publicDomain: [] as MediaSummary[],
      classicTv: [] as MediaSummary[],
    }));

    return {
      // The hero wants artwork that is wide, so titles with a backdrop lead.
      hero: [...movieTop, ...seriesTop].filter((entry) => entry.backdrop).slice(0, 10),
      trending: [...movieTop, ...seriesTop],
      popularMovies: moviePopular,
      popularShows: seriesPopular,
      topRatedMovies: movieRated,
      topRatedShows: seriesRated,
      nowPlaying: movieYear,
      comingSoon: seriesYear,
      newMovies: movieYear,
      newShows: seriesYear,
      publicDomain: archive.publicDomain,
      classicTv: archive.classicTv,
      genres: [],
    } satisfies CatalogHome;
  });
}

export async function browse(
  kind: MediaKind,
  genre: string,
  skip?: number,
): Promise<MediaSummary[]> {
  return catalogPage(kind, 'top', { genre, skip });
}

export async function search(
  query: string,
  kind: MediaKind | 'all' = 'all',
): Promise<MediaSummary[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  return cached(`search:${kind}:${trimmed.toLowerCase()}`, async () => {
    const wanted = kind === 'all' ? (['movie', 'tv'] as const) : ([kind] as const);
    const results = await Promise.all(
      wanted.map(async (target) => {
        try {
          const payload = await cinemetaFetch<{ metas?: CinemetaMeta[] }>(
            `/catalog/${toCinemetaKind(target)}/top/search=${encodeURIComponent(trimmed)}.json`,
          );
          return toRow(payload.metas ?? [], target);
        } catch {
          return [];
        }
      }),
    );

    // The Archive is searched alongside the film database: a public-domain
    // classic is a real answer to "detour" even when the database has never
    // heard of it.
    const archive = kind === 'tv' ? [] : await archiveSearchResults(trimmed);

    return [...results.flat(), ...archive];
  });
}

export async function titleDetails(id: string, kind: MediaKind): Promise<TitleDetails> {
  // Archive entries carry their own id and their own record.
  if (id.startsWith('ia:')) {
    return cached(`meta:archive:${id}`, () => archiveTitleDetails(id));
  }

  return cached(`meta:${kind}:${id}`, async () => {
    const payload = await cinemetaFetch<{ meta?: CinemetaMeta }>(
      `/meta/${toCinemetaKind(kind)}/${encodeURIComponent(id)}.json`,
    );
    const meta = payload.meta;
    if (!meta) throw new Error('No such title.');

    // Cinemeta answers a wrong-type request with whatever record it has for
    // that id rather than a 404 — asking for a series id as a movie returns a
    // different film entirely. A record whose type disagrees with the request
    // is therefore not the title that was asked for: the id is re-resolved
    // under the type its own metadata declares.
    const declaredKind = meta.type === 'series' ? 'tv' : meta.type === 'movie' ? 'movie' : kind;
    if (declaredKind !== kind) {
      return cached(`meta:${declaredKind}:${id}`, () =>
        titleDetails(id, declaredKind),
      );
    }

    const summary = normalizeMeta(meta, kind);
    if (!summary) throw new Error('No such title.');

    const episodes = kind === 'tv' ? normalizeEpisodes(meta.videos) : {};
    const seasons = kind === 'tv' ? seasonsFrom(episodes) : [];

    return {
      media: summary,
      tagline: meta.awards,
      status: meta.status,
      homepage: undefined,
      cast: normalizeCast(meta),
      crew: normalizeCrew(meta),
      trailer: pickTrailer(meta),
      seasons,
      episodes,
      similar: [],
      recommendations: [],
      keywords: (meta.genre ?? meta.genres ?? []).map((genre) => genre),
    } satisfies TitleDetails;
  });
}
