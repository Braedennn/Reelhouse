// The Android-side catalog: Cinemeta, the same public metadata service the
// desktop app reads, through the native client.
//
// A compact reimplementation of the server's transforms — Cinemeta's meta
// JSON is a flat shape and the app only needs summaries, details, episodes
// and cast from it.

import { androidGet } from './http';
import type { CatalogHome, Episode, MediaKind, MediaSummary, Season, TitleDetails } from '@/lib/types';

const BASE = 'https://v3-cinemeta.strem.io';

interface CinemetaVideo {
  id?: string;
  name?: string;
  title?: string;
  season?: number;
  episode?: number;
  overview?: string;
  description?: string;
  thumbnail?: string;
  rating?: string;
  released?: string;
  firstAired?: string;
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
  year?: string;
  runtime?: string;
  poster?: string;
  background?: string;
  logo?: string;
  trailerStreams?: { title?: string; ytId?: string }[];
  videos?: CinemetaVideo[];
}

async function cinemeta<T>(path: string): Promise<T> {
  const response = await androidGet(`${BASE}${path}`, { timeoutMs: 12_000 });
  if (response.status !== 200) throw new Error(`cinemeta answered ${response.status}`);
  return JSON.parse(response.body) as T;
}

function toCinemetaKind(kind: MediaKind): 'movie' | 'series' {
  return kind === 'tv' ? 'series' : 'movie';
}

function parseRuntime(value?: string): number | undefined {
  const match = value?.match(/(\d+)/);
  if (!match?.[1]) return undefined;
  const minutes = Number(match[1]);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : undefined;
}

function parseYear(value?: string): number | undefined {
  const match = value?.match(/(19|20)\d{2}/);
  if (!match) return undefined;
  const year = Number(match[0]);
  return Number.isFinite(year) ? year : undefined;
}

function posterUrlOf(value?: string): string | null {
  if (!value) return null;
  return value.startsWith('http') ? value : `https://images.metahub.space${value}`;
}

function normalizeMeta(meta: CinemetaMeta, fallbackKind?: MediaKind): MediaSummary | null {
  const id = meta.imdb_id ?? meta.id;
  if (!id || !/^tt\d+$/.test(id)) return null;
  const kind: MediaKind =
    meta.type === 'series' ? 'tv' : meta.type === 'movie' ? 'movie' : (fallbackKind ?? 'movie');
  const rating = Number(meta.imdbRating);
  const genres = (meta.genre ?? meta.genres ?? []).filter(Boolean);
  return {
    id,
    kind,
    title: meta.name ?? id,
    overview: meta.description?.replace(/\s+/g, ' ').trim() || undefined,
    poster: posterUrlOf(meta.poster),
    backdrop: posterUrlOf(meta.background),
    logo: posterUrlOf(meta.logo),
    year: parseYear(meta.year ?? meta.released),
    rating: Number.isFinite(rating) && rating > 0 ? rating : undefined,
    runtime: parseRuntime(meta.runtime),
    genres,
  };
}

function normalizeEpisodes(videos?: CinemetaVideo[]): Record<number, readonly Episode[]> {
  const bySeason = new Map<number, Episode[]>();
  if (!videos?.length) return {};
  let running = 0;
  for (const video of videos) {
    const season = video.season ?? 1;
    const number = video.episode ?? 1;
    const list = bySeason.get(season) ?? [];
    running += 1;
    list.push({
      id: running,
      seasonNumber: season,
      episodeNumber: number,
      title: video.title ?? video.name ?? `Episode ${number}`,
      overview: video.overview?.replace(/\s+/g, ' ').trim() || undefined,
      still: video.thumbnail ? posterUrlOf(video.thumbnail) : null,
      rating: video.rating ? Number(video.rating) : undefined,
      airDate: video.released ?? video.firstAired,
    });
    bySeason.set(season, list);
  }
  const out: Record<number, readonly Episode[]> = {};
  for (const [season, list] of bySeason) {
    out[season] = list.sort((a, b) => a.episodeNumber - b.episodeNumber);
  }
  return out;
}

function seasonsFrom(episodes: Record<number, readonly Episode[]>): Season[] {
  return Object.keys(episodes)
    .map(Number)
    .sort((a, b) => a - b)
    .map((number) => ({
      id: number,
      number,
      name: `Season ${number}`,
      episodeCount: episodes[number]?.length ?? 0,
    }));
}

async function shelf(kind: MediaKind, catalogId: string): Promise<MediaSummary[]> {
  try {
    const payload = await cinemeta<{ metas?: CinemetaMeta[] }>(
      `/catalog/${toCinemetaKind(kind)}/${catalogId}.json`,
    );
    return (payload.metas ?? [])
      .map((meta) => normalizeMeta(meta, kind))
      .filter((entry): entry is MediaSummary => entry !== null);
  } catch {
    return [];
  }
}

export async function androidHome(): Promise<CatalogHome> {
  const [movieTop, moviePopular, seriesTop, seriesPopular] = await Promise.all([
    shelf('movie', 'top'),
    shelf('movie', 'popular'),
    shelf('tv', 'top'),
    shelf('tv', 'popular'),
  ]);
  return {
    hero: [...movieTop, ...seriesTop].filter((entry) => entry.backdrop).slice(0, 8),
    trending: [...movieTop, ...seriesTop].slice(0, 20),
    popularMovies: moviePopular,
    popularShows: seriesPopular,
    topRatedMovies: [],
    topRatedShows: [],
    genres: [],
  };
}

export async function androidSearch(query: string, kind: MediaKind | 'all' = 'all'): Promise<MediaSummary[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const wanted = kind === 'all' ? (['movie', 'tv'] as const) : ([kind] as const);
  const results = await Promise.all(
    wanted.map(async (target) => {
      try {
        const payload = await cinemeta<{ metas?: CinemetaMeta[] }>(
          `/catalog/${toCinemetaKind(target)}/top/search=${encodeURIComponent(trimmed)}.json`,
        );
        return (payload.metas ?? [])
          .map((meta) => normalizeMeta(meta, target))
          .filter((entry): entry is MediaSummary => entry !== null);
      } catch {
        return [] as MediaSummary[];
      }
    }),
  );
  return results.flat().slice(0, 40);
}

export async function androidTitle(id: string, kind: MediaKind): Promise<TitleDetails> {
  const payload = await cinemeta<{ meta?: CinemetaMeta }>(`/meta/${toCinemetaKind(kind)}/${id}.json`);
  const meta = payload.meta ?? {};
  const media = normalizeMeta(meta, kind);
  if (!media) throw new Error('title unavailable');
  const episodes = normalizeEpisodes(meta.videos);
  return {
    media,
    seasons: seasonsFrom(episodes),
    episodes,
    cast: (meta.cast ?? []).slice(0, 20).map((name, index) => ({
      id: index,
      name,
      character: '',
      profile: null,
    })),
    crew: [],
    trailer: meta.trailerStreams?.[0]?.ytId
      ? { name: 'Trailer', site: 'YouTube', key: meta.trailerStreams[0].ytId }
      : undefined,
    similar: [],
    recommendations: [],
  };
}