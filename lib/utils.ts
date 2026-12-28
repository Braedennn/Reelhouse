import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Episode, MediaId, MediaKind, TitleDetails } from '@/lib/types';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatRuntime(minutes?: number): string | null {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  if (rest === 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

export function formatYear(date?: string | number | null): string | null {
  if (date === undefined || date === null || date === '') return null;
  if (typeof date === 'number') return Number.isFinite(date) ? String(date) : null;
  const year = date.slice(0, 4);
  return /^\d{4}$/.test(year) ? year : null;
}

/** "1:04:12" or "04:12" — the player's canonical clock format. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
}

/** "-1:04" style remaining time, used when the user asks for it. */
export function formatRemaining(current: number, duration: number): string {
  const remaining = Math.max(0, duration - current);
  return `-${formatTime(remaining)}`;
}

export function formatBytes(bytes?: number): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const decimals = value >= 100 || unit === 0 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unit]}`;
}

export function formatRating(rating?: number): string | null {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) return null;
  return rating.toFixed(1);
}

/** An IMDb id ("tt1375666") — the app's canonical title key. */
export const IMDB_ID = /^tt\d{5,10}$/;

export function isImdbId(value: unknown): value is string {
  return typeof value === 'string' && IMDB_ID.test(value);
}

/**
 * An Internet Archive entry id ("ia:the-ducktators-1942").
 *
 * The Archive is not a film database and its entries are not IMDb ids, so
 * they carry their own prefix and are never confused with one.
 */
export const ARCHIVE_ID = /^ia:[a-z0-9][a-z0-9._-]{0,120}$/i;

export function isArchiveId(value: unknown): value is string {
  return typeof value === 'string' && ARCHIVE_ID.test(value);
}

/** Anything the title routes will accept. */
export function isCatalogId(value: unknown): value is string {
  return isImdbId(value) || isArchiveId(value);
}

export function episodeLabel(season: number, episode: number): string {
  return `S${season} · E${episode}`;
}

export function mediaHref(media: { id: MediaId; kind: MediaKind }): string {
  return `/title/${media.kind}/${media.id}`;
}

export function watchHref(options: {
  id: MediaId;
  kind: MediaKind;
  season?: number;
  episode?: number;
}): string {
  const base = `/watch/${options.kind}/${options.id}`;
  if (options.kind === 'tv' && options.season !== undefined && options.episode !== undefined) {
    return `${base}?s=${options.season}&e=${options.episode}`;
  }
  return base;
}

/** A stable key for the progress store — series are keyed by season+episode. */
export function progressKey(id: MediaId, kind: MediaKind, season?: number, episode?: number): string {
  if (kind === 'tv') return `${kind}:${id}:${season ?? 1}:${episode ?? 1}`;
  return `${kind}:${id}`;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** True when a progress point is worth offering to resume from. */
export function isResumeWorthwhile(seconds: number, duration: number): boolean {
  if (!Number.isFinite(seconds) || seconds < 30) return false;
  if (!Number.isFinite(duration) || duration <= 0) return true;
  // Within the last two minutes, or the first ninety seconds — not worth it.
  if (seconds > duration - 120) return false;
  return seconds > 90;
}

export interface ResumeProgress {
  readonly t: number;
  readonly dur: number;
  readonly at: number;
  readonly season?: number;
  readonly episode?: number;
  readonly episodeTitle?: string;
  readonly completed?: boolean;
}

export interface TitleResume {
  readonly key: string;
  readonly point: ResumeProgress;
  readonly season?: number;
  readonly episode?: number;
}

export interface TitlePlayback {
  readonly resume?: TitleResume;
  readonly season?: number;
  readonly episode?: number;
}

type EpisodeDetails = Pick<TitleDetails, 'seasons' | 'episodes'>;

function findTitleProgress(
  progress: Readonly<Record<string, ResumeProgress | undefined>>,
  id: MediaId,
  kind: MediaKind,
  resumeOnly: boolean,
): TitleResume | undefined {
  const base = `${kind}:${id}`;
  let latest: TitleResume | undefined;

  for (const [key, point] of Object.entries(progress)) {
    if (!point || (resumeOnly && (point.completed || !isResumeWorthwhile(point.t, point.dur)))) continue;

    let season: number | undefined;
    let episode: number | undefined;
    if (kind === 'movie') {
      if (key !== base) continue;
    } else {
      const match = key.startsWith(`${base}:`)
        ? key.slice(base.length + 1).match(/^(\d+):(\d+)$/)
        : null;
      if (!match) continue;
      season = Number(match[1]);
      episode = Number(match[2]);
    }

    if (!latest || (point.at ?? 0) > (latest.point.at ?? 0)) {
      latest = { key, point, season, episode };
    }
  }

  return latest;
}

/** The newest resumable movie or episode belonging to one title. */
export function findTitleResume(
  progress: Readonly<Record<string, ResumeProgress | undefined>>,
  id: MediaId,
  kind: MediaKind,
): TitleResume | undefined {
  return findTitleProgress(progress, id, kind, true);
}

/** The newest activity, including a finished episode or a just-started one. */
export function findLatestTitleProgress(
  progress: Readonly<Record<string, ResumeProgress | undefined>>,
  id: MediaId,
  kind: MediaKind,
): TitleResume | undefined {
  return findTitleProgress(progress, id, kind, false);
}

/** The following episode in catalog order, including across a season boundary. */
export function findNextEpisode(
  details: EpisodeDetails,
  season: number,
  episode: number,
): Episode | undefined {
  const episodes = details.episodes[season] ?? [];
  const index = episodes.findIndex((entry) => entry.episodeNumber === episode);
  if (index < 0) return undefined;
  if (index < episodes.length - 1) return episodes[index + 1];

  const seasonIndex = details.seasons.findIndex((entry) => entry.number === season);
  if (seasonIndex < 0) return undefined;
  for (const nextSeason of details.seasons.slice(seasonIndex + 1)) {
    const first = details.episodes[nextSeason.number]?.[0];
    if (first) return first;
  }
  return undefined;
}

/** Where a title's main Play/Continue action should lead. */
export function findTitlePlayback(
  progress: Readonly<Record<string, ResumeProgress | undefined>>,
  id: MediaId,
  kind: MediaKind,
  details?: EpisodeDetails,
): TitlePlayback {
  const latest = findLatestTitleProgress(progress, id, kind);
  const resume = latest && !latest.point.completed && isResumeWorthwhile(latest.point.t, latest.point.dur)
    ? latest
    : undefined;
  if (kind === 'movie') return { resume };

  let season = latest?.season;
  let episode = latest?.episode;
  if (latest?.point.completed && latest.season !== undefined && latest.episode !== undefined && details) {
    const next = findNextEpisode(details, latest.season, latest.episode);
    if (next) {
      season = next.seasonNumber;
      episode = next.episodeNumber;
    }
  }

  if (season === undefined || episode === undefined) {
    const firstSeason = details?.seasons.find((entry) => (details.episodes[entry.number]?.length ?? 0) > 0);
    const first = firstSeason ? details?.episodes[firstSeason.number]?.[0] : undefined;
    season = first?.seasonNumber;
    episode = first?.episodeNumber;
  }

  return { resume, season, episode };
}

/**
 * Cinemeta artwork comes back as complete metahub URLs:
 *   https://images.metahub.space/{poster|background|logo}/{size}/{ttId}/img
 * The segment between the type and the id names the size, so an intended
 * display size can still be chosen on a URL that is already absolute.
 */

type MetahubSize = 'small' | 'medium' | 'large';

const METAHUB_IMAGE =
  /^https:\/\/images\.metahub\.space\/(poster|background|logo)\/(small|medium|large)\/(tt\d+)\/img$/;

function metahubResize(url: string, size: MetahubSize): string {
  const match = url.match(METAHUB_IMAGE);
  return match ? `https://images.metahub.space/${match[1]}/${size}/${match[3]}/img` : url;
}

export function posterUrl(
  path?: string | null,
  size: 'w342' | 'w500' | 'original' = 'w500',
): string | null {
  if (!path) return null;
  if (!path.startsWith('https://images.metahub.space/')) return path;
  const wanted: MetahubSize = size === 'w342' ? 'small' : size === 'w500' ? 'medium' : 'large';
  return metahubResize(path, wanted);
}

export function backdropUrl(path?: string | null): string | null {
  if (!path) return null;
  return metahubResize(path, 'medium');
}

export function logoUrl(path?: string | null): string | null {
  if (!path) return null;
  return metahubResize(path, 'medium');
}
