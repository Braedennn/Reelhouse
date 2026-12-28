// The Internet Archive provider.
//
// The Archive is a public library of freely distributable material: feature
// films and classic television in the public domain or under a Creative
// Commons licence. It needs no key, no account and no scraping rules — the
// files are served straight off its own CDN with Range support, so seeking
// and resuming work exactly as they do with any other source.
//
// It resolves two ways:
//
//   1. By the app's own id ("ia:<identifier>"), when the title was reached
//      through the Archive shelf in the catalog.
//   2. By name and year, for anything else — a title that happens to be in
//      the public domain plays even when it was found through the film
//      database.
//
// The year is treated as part of the identity, not a hint: two films share a
// name often enough that matching on the name alone would put the wrong one
// on the screen.

import {
  fileUrl,
  itemMetadata,
  isPublicDomain,
  normalizeItem,
  parseRuntime,
  search,
  type ArchiveFile,
  type ArchiveItem,
} from '@/lib/server/archive';
import { buildSeries, type ArchiveEpisode } from '@/lib/server/archive-episodes';
import { cachedValue } from '@/lib/server/cache';
import { scoreTitle } from '@/lib/server/title-match';
import type {
  Provider,
  ProviderEpisode,
  ProviderQuery,
  ProviderSourceCandidate,
} from '@/lib/server/providers/types';

/** The id prefix the catalog uses for Archive entries. */
export const ARCHIVE_PREFIX = 'ia:';

const SEARCH_TTL_MS = 5 * 60_000;
const ITEM_TTL_MS = 30 * 60_000;

/** How close a search hit's title has to be before it is considered a match. */
const MIN_TITLE_SCORE = 80;

export function archiveId(identifier: string): string {
  return `${ARCHIVE_PREFIX}${identifier}`;
}

export function archiveIdentifier(id: string): string | null {
  return id.startsWith(ARCHIVE_PREFIX) ? id.slice(ARCHIVE_PREFIX.length) : null;
}

/** Containers Chromium can actually open. */
const PLAYABLE = /\.(mp4|m4v|webm|mov)$/i;

/** The quality label the resolver scores a candidate by. */
function qualityOf(height: number | undefined): string {
  if (!height || !Number.isFinite(height)) return 'auto';
  if (height >= 2000) return '2160p';
  if (height >= 1400) return '1440p';
  if (height >= 1000) return '1080p';
  if (height >= 700) return '720p';
  if (height >= 450) return '480p';
  if (height >= 300) return '360p';
  return 'auto';
}

async function loadItem(identifier: string): Promise<ArchiveItem> {
  return cachedValue(`archive:item:${identifier}`, { ttlMs: ITEM_TTL_MS }, async () =>
    normalizeItem(identifier, await itemMetadata(identifier)),
  );
}

/** Escapes a title for a Lucene phrase query. */
function phrase(value: string): string {
  return value.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Finds the item that matches a title, inside one search result set.
 *
 * The name has to match closely and the year has to agree. When the catalog
 * knows the year, a hit from another year is a different film with the same
 * name and is not a match at all.
 */
function pickMatch(
  docs: readonly { identifier: string; title?: string; year?: number | string }[],
  title: string,
  year: number | undefined,
): string | null {
  let best: { identifier: string; score: number } | null = null;

  for (const doc of docs) {
    if (!doc.identifier) continue;

    const itemTitle = doc.title ?? doc.identifier;
    const docYear =
      typeof doc.year === 'number'
        ? doc.year
        : typeof doc.year === 'string'
          ? Number.parseInt(doc.year.slice(0, 4), 10)
          : undefined;

    // The year is part of the identity when it is known.
    if (year !== undefined) {
      if (docYear === undefined) continue;
      if (Math.abs(docYear - year) > 1) continue;
    }

    const titleScore = scoreTitle(title, itemTitle);
    if (titleScore < MIN_TITLE_SCORE) continue;

    // An exact year match outranks a near miss.
    const score = titleScore + (docYear === year ? 10 : 0);
    if (!best || score > best.score) {
      best = { identifier: doc.identifier, score };
    }
  }

  return best?.identifier ?? null;
}

/**
 * Looks a title up on the Archive.
 *
 * The public-domain search runs first. Only if it finds nothing does the
 * search widen to everything the Archive holds — a title that is not marked
 * as public domain is still findable, it is just not what the app puts on a
 * shelf.
 */
async function findByTitle(
  title: string,
  year: number | undefined,
): Promise<ArchiveItem | null> {
  const quoted = phrase(title);
  if (!quoted) return null;

  const base = `mediatype:movies AND title:"${quoted}"`;
  const queries = [`${base} AND licenseurl:(*publicdomain*)`, base];

  for (const query of queries) {
    const result = await cachedValue(
      `archive:search:${query}:${year ?? 'any'}`,
      { ttlMs: SEARCH_TTL_MS },
      async () => search({ query, rows: 20, sort: '-downloads' }),
    ).catch(() => ({ numFound: 0, docs: [] }));

    // Within an unrestricted result set, a public-domain item wins.
    const ordered = [...result.docs].sort((a, b) => {
      const left = isPublicDomain(a) ? 1 : 0;
      const right = isPublicDomain(b) ? 1 : 0;
      return right - left;
    });

    const identifier = pickMatch(ordered, title, year);
    if (identifier) return loadItem(identifier);
  }

  return null;
}

function toCandidate(
  identifier: string,
  file: ArchiveFile,
  subtitleFile: string | undefined,
): ProviderSourceCandidate | null {
  if (!PLAYABLE.test(file.name)) return null;

  const subtitles = subtitleFile
    ? [
        {
          url: fileUrl(identifier, subtitleFile),
          language: 'en',
          label: 'English',
          kind: 'subtitles' as const,
        },
      ]
    : [];

  return {
    url: fileUrl(identifier, file.name),
    kind: 'mp4',
    quality: qualityOf(file.height),
    referer: 'https://archive.org/',
    headers: {},
    subtitles,
    sizeBytes: file.size,
    label: file.height ? `Archive.org · ${file.height}p` : 'Archive.org',
  };
}

/** Every rendition of one episode, best first. */
function candidatesFor(
  identifier: string,
  episode: ArchiveEpisode,
): ProviderSourceCandidate[] {
  const files: ArchiveFile[] = [
    { name: episode.file, height: episode.height, size: episode.size },
    ...(episode.alternatives ?? []),
  ];

  const candidates: ProviderSourceCandidate[] = [];
  const seen = new Set<string>();

  for (const file of files) {
    if (seen.has(file.name)) continue;
    seen.add(file.name);
    const candidate = toCandidate(identifier, file, episode.subtitleFile);
    if (candidate) candidates.push(candidate);
  }

  return candidates;
}

export function createArchiveProvider(): Provider {
  return {
    id: 'archive',
    label: 'Internet Archive',
    // Below a hand-written provider: the user's own sources come first.
    priority: 20,
    kinds: ['movie', 'tv'],

    async resolve(query: ProviderQuery): Promise<readonly ProviderEpisode[]> {
      // An id that came from the Archive shelf names the item outright; that
      // route skips both the search and the runtime check, because a shelf
      // was curated on purpose.
      let identifier = archiveIdentifier(query.id ?? '');
      const fromShelf = Boolean(identifier);

      // Anything else has to be found by name, and the year has to agree.
      if (!identifier) {
        const match = await findByTitle(query.title, query.year);
        identifier = match?.identifier ?? null;
      }

      if (!identifier) return [];

      let item: ArchiveItem;
      try {
        item = await loadItem(identifier);
      } catch {
        // An item that cannot be read is not an error — it is an absence.
        return [];
      }

      const series = buildSeries(item.title, item.files);
      if (series.episodes.length === 0) return [];

      const isTv = query.kind === 'tv' && series.isSeries;
      const found = isTv
        ? series.episodes.find(
            (entry) =>
              entry.season === (query.season ?? 1) &&
              entry.number === (query.episode ?? 1),
          )
        : undefined;
      if (isTv && !found) return [];

      // Name and year are not enough to separate a feature from a one-minute
      // clip with the same title, nor a real episode from a sketch with the
      // same name. The catalog knows the runtime, so when both numbers exist
      // they have to be the same film or episode. The item's declared runtime
      // is often missing; the video file knows its own length, and that is
      // the same number.
      if (!fromShelf && query.runtimeMinutes) {
        const known = query.runtimeMinutes;
        if (isTv && found?.duration) {
          if (found.duration / 60 < known * 0.35 || found.duration / 60 > known * 2.2) return [];
        } else if (!isTv) {
          const primary = series.episodes[0];
          const file = primary
            ? item.files.find((entry) => entry.name === primary.file)
            : undefined;
          const seconds =
            parseRuntime(item.runtime) ?? (file?.length ? parseRuntime(file.length) : undefined);
          if (seconds !== undefined) {
            const itemMinutes = seconds / 60;
            if (itemMinutes < known * 0.35 || itemMinutes > known * 2.2) return [];
          }
        }
      }

      if (isTv) {
        const episodeSources = candidatesFor(identifier, found as ArchiveEpisode);
        if (episodeSources.length === 0) return [];

        return [
          {
            providerId: 'archive',
            providerEpisodeId: `ia:${identifier}:${(found as ArchiveEpisode).file}`,
            seasonNumber: (found as ArchiveEpisode).season,
            episodeNumber: (found as ArchiveEpisode).number,
            title: (found as ArchiveEpisode).title,
            sources: episodeSources,
          },
        ];
      }

      // A film: the first episode is the film.
      const first = series.episodes[0];
      if (!first) return [];
      const sources = candidatesFor(identifier, first);
      if (sources.length === 0) return [];

      return [
        {
          providerId: 'archive',
          providerEpisodeId: `ia:${identifier}:${first.file}`,
          seasonNumber: 0,
          episodeNumber: 0,
          title: first.title,
          sources,
        },
      ];
    },
  };
}
