// The Internet Archive client.
//
// The Archive is a public, keyless library of freely distributable material:
// feature films and classic television that are in the public domain or carry
// a Creative Commons licence. Every item carries real metadata (year, runtime,
// genre, creator), real artwork, and real video files served over plain HTTPS
// with Range support — which is what makes seeking and resuming work.
//
// This module is the only place that knows the Archive's URL shapes and its
// JSON. Everything above it sees normalised records.

import { upstreamText } from '@/lib/server/upstream';

export const ARCHIVE_HOST = 'https://archive.org';
export const DOWNLOAD_HOST = 'https://archive.org/download';

/**
 * Collections the app can browse, in the order the shelves present them.
 *
 * Every query is gated on a declared public-domain licence. The Archive's
 * collections are not licence guarantees — a feature film collection holds
 * items with no licence at all, and an uploader's "public domain" mark on a
 * film that is not in the public domain is a mistake the app should not
 * repeat. The gate keeps the shelves to the films that really are free.
 */
export interface Collection {
  readonly id: string;
  readonly title: string;
  readonly query: string;
  readonly blurb: string;
}

const PUBLIC_DOMAIN = 'licenseurl:(*publicdomain*)';

export const COLLECTIONS: readonly Collection[] = [
  {
    id: 'feature_films',
    title: 'Public Domain Features',
    query: `mediatype:movies AND collection:feature_films AND ${PUBLIC_DOMAIN}`,
    blurb: 'Full-length theatrical features that anyone can watch, forever.',
  },
  {
    id: 'classic_tv',
    title: 'Classic TV',
    query: `mediatype:movies AND collection:(classic_tv*) AND ${PUBLIC_DOMAIN}`,
    blurb: 'Complete series with every episode, ready to binge.',
  },
  {
    id: 'silent_films',
    title: 'Silent Era',
    query: `mediatype:movies AND collection:silent_films AND ${PUBLIC_DOMAIN}`,
    blurb: 'The first decades of cinema, in black and white.',
  },
];

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

export interface ArchiveDoc {
  readonly identifier: string;
  readonly title?: string;
  readonly year?: number | string;
  readonly downloads?: number;
  readonly item_size?: number;
  readonly runtime?: string;
  readonly subject?: string | readonly string[];
  readonly genre?: string | readonly string[];
  readonly collection?: string | readonly string[];
  readonly creator?: string | readonly string[];
  /** The licence the uploader declared. An array on search hits. */
  readonly licenseurl?: string | readonly string[];
  readonly addeddate?: string;
}

export interface ArchiveSearch {
  readonly numFound: number;
  readonly docs: readonly ArchiveDoc[];
}

const SEARCH_FIELDS = [
  'identifier',
  'title',
  'year',
  'downloads',
  'item_size',
  'runtime',
  'subject',
  'genre',
  'collection',
  'creator',
  'licenseurl',
  'addeddate',
] as const;

/**
 * Is this item's licence a public-domain one?
 *
 * The Archive's `licenseurl` field is machine-readable, and the value that
 * matters is a creativecommons.org public-domain mark. An item that declares
 * nothing is *not* treated as public domain: an undeclared licence is an
 * unknown licence, and an unknown licence does not belong on a shelf of
 * films anyone can watch freely.
 */
export function isPublicDomain(doc: ArchiveDoc): boolean {
  const raw = doc.licenseurl;
  const values = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : [];
  return values.some((value) => /publicdomain/i.test(value));
}

export interface SearchOptions {
  readonly query: string;
  readonly rows?: number;
  readonly page?: number;
  /** A Lucene sort expression, e.g. "-downloads" or "year asc". */
  readonly sort?: string;
}

/**
 * Runs an advanced search.
 *
 * The Archive asks well-behaved clients not to hammer it, so every caller
 * goes through the catalog's cache rather than fetching per request.
 */
export async function search(options: SearchOptions): Promise<ArchiveSearch> {
  const { query, rows = 24, page = 1, sort } = options;

  const params = new URLSearchParams();
  params.set('q', query);
  for (const field of SEARCH_FIELDS) params.append('fl[]', field);
  params.set('rows', String(rows));
  params.set('page', String(page));
  params.set('output', 'json');
  if (sort) params.append('sort[]', sort);

  const response = await upstreamText(`${ARCHIVE_HOST}/advancedsearch.php?${params.toString()}`, {
    headers: { accept: 'application/json' },
    timeoutMs: 12_000,
    retries: 1,
  });

  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Archive search failed with ${response.status}`);
  }

  const payload = JSON.parse(response.body) as {
    response?: { numFound?: number; docs?: ArchiveDoc[] };
  };

  return {
    numFound: payload.response?.numFound ?? 0,
    docs: Array.isArray(payload.response?.docs) ? payload.response.docs : [],
  };
}

/* ------------------------------------------------------------------ */
/* Item metadata                                                       */
/* ------------------------------------------------------------------ */

export interface ArchiveFile {
  readonly name: string;
  readonly format?: string;
  readonly size?: number;
  readonly length?: string;
  readonly width?: number;
  readonly height?: number;
  readonly original?: string;
  readonly source?: string;
}

/**
 * The Archive hands its file sizes and dimensions back as strings.
 *
 * "6541454324" is a perfectly good byte count and a terrible number to do
 * arithmetic with, so the numeric fields are converted once, here, where the
 * raw shape is known.
 */
interface RawArchiveFile {
  readonly name?: string;
  readonly format?: string;
  readonly size?: string | number;
  readonly length?: string | number;
  readonly width?: string | number;
  readonly height?: string | number;
  readonly original?: string;
  readonly source?: string;
}

function numeric(value: string | number | undefined): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeFiles(files: readonly RawArchiveFile[] | undefined): ArchiveFile[] {
  if (!Array.isArray(files)) return [];
  const normalized: ArchiveFile[] = [];
  for (const file of files) {
    if (!file?.name) continue;
    normalized.push({
      name: file.name,
      format: file.format,
      size: numeric(file.size),
      length: file.length === undefined ? undefined : String(file.length),
      width: numeric(file.width),
      height: numeric(file.height),
      original: file.original,
      source: file.source,
    });
  }
  return normalized;
}

export interface ArchiveMetadata {
  readonly metadata?: Record<string, unknown>;
  readonly files?: readonly RawArchiveFile[];
  readonly server?: string;
  readonly dir?: string;
  readonly d1?: string;
}

/** Fetches the full metadata record for one item. */
export async function itemMetadata(identifier: string): Promise<ArchiveMetadata> {
  const response = await upstreamText(
    `${ARCHIVE_HOST}/metadata/${encodeURIComponent(identifier)}`,
    {
      headers: { accept: 'application/json' },
      timeoutMs: 15_000,
      retries: 1,
    },
  );

  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Archive metadata failed with ${response.status} for ${identifier}`);
  }

  return JSON.parse(response.body) as ArchiveMetadata;
}

/** The item's poster artwork. */
export function posterUrl(identifier: string): string {
  return `${ARCHIVE_HOST}/services/img/${encodeURIComponent(identifier)}`;
}

/**
 * The absolute download URL for a file inside an item.
 *
 * The canonical `/download/<identifier>/<path>` form is used on purpose: it
 * resolves to whichever storage node is healthy, and it honours Range
 * requests. The node-specific form (`<server>/<dir>/<file>`) pins one machine
 * and fails when that machine goes away.
 */
export function fileUrl(identifier: string, fileName: string): string {
  const encoded = fileName.split('/').map(encodeURIComponent).join('/');
  return `${DOWNLOAD_HOST}/${encodeURIComponent(identifier)}/${encoded}`;
}

/* ------------------------------------------------------------------ */
/* Normalising                                                         */
/* ------------------------------------------------------------------ */

function asStringArray(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string');
  }
  return [];
}

function firstNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function parseYear(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const match = value.match(/(1[89]\d{2}|20\d{2})/);
  return match?.[1] ? Number.parseInt(match[1], 10) : undefined;
}

/**
 * The year, read out of the title when the item has no year field.
 *
 * Plenty of Archive uploads carry the year in their name and nowhere else
 * ("His New Job ( Charles Chaplin-1915)"), and a shelf of films with no dates
 * on them looks like a shelf of rubbish.
 */
export function parseYearFromTitle(title: string): number | undefined {
  const match = title.match(/\b(1[89]\d{2}|20\d{2})\b/);
  return match?.[1] ? Number.parseInt(match[1], 10) : undefined;
}

/** Runtime as a number of seconds. The Archive stores "1:54:15" or "95.5". */
export function parseRuntime(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;

  if (value.includes(':')) {
    const parts = value.split(':').map((part) => Number.parseInt(part, 10));
    if (parts.some((part) => !Number.isFinite(part))) return undefined;
    const [hours, minutes, seconds] = parts;
    if (hours !== undefined && minutes !== undefined && seconds !== undefined) {
      return hours * 3600 + minutes * 60 + seconds;
    }
    if (minutes !== undefined && seconds !== undefined) return minutes * 60 + seconds;
    return undefined;
  }

  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
};

/** The description, stripped of the Archive's markup. */
export function cleanDescription(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;

  const text = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|[a-z]+);/gi, (match, entity: string) => {
      const key = entity.toLowerCase();
      if (ENTITIES[key]) return ENTITIES[key] as string;
      const numeric = Number.parseInt(entity.replace('#', ''), 10);
      return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : match;
    })
    .replace(/\s+/g, ' ')
    .trim();

  return text.length > 0 ? text : undefined;
}

/**
 * The genres a title really has.
 *
 * The Archive's "genre" field is often missing, and its "subject" field is a
 * free-text bag that often contains nothing but the title again. Falling back
 * to the raw subjects would put "The Ducktators (1942)" in the genre chip
 * next to the title, which is worse than showing no genre at all.
 *
 * So the subjects are mined for recognised genre words instead.
 */
const GENRE_WORDS = [
  'comedy',
  'drama',
  'western',
  'horror',
  'thriller',
  'documentary',
  'animation',
  'cartoon',
  'short',
  'silent',
  'noir',
  'adventure',
  'romance',
  'musical',
  'science fiction',
  'fantasy',
  'mystery',
  'crime',
  'war',
  'family',
  'children',
  'educational',
  'news',
  'sports',
  'music',
];

/** Turns a subject list into a genre list, ignoring noise. */
function genresFromSubjects(subjects: readonly string[]): string[] {
  const found: string[] = [];
  for (const subject of subjects) {
    const lower = subject.toLowerCase();
    for (const word of GENRE_WORDS) {
      if (!lower.includes(word)) continue;
      const label = word[0]?.toUpperCase() + word.slice(1);
      if (label && !found.includes(label)) found.push(label);
    }
  }
  return found.slice(0, 6);
}

/**
 * The subjects, with the ones that merely repeat the title removed.
 *
 * Plenty of Archive items carry a subject that is the title with a year on the
 * end. Keeping them means the detail page lists the title twice.
 */
function cleanSubjects(subjects: readonly string[], title: string): string[] {
  const bare = title
    .toLowerCase()
    .replace(/\s*[([]?(?:19|20)\d{2}[)\]]?\s*$/, '')
    .replace(/[^a-z0-9]+/g, '');

  return subjects.filter((subject) => {
    const value = subject
      .toLowerCase()
      .replace(/\s*[([]?(?:19|20)\d{2}[)\]]?\s*$/, '')
      .replace(/[^a-z0-9]+/g, '');
    return value.length > 1 && value !== bare;
  });
}

export interface ArchiveItem {
  readonly identifier: string;
  readonly title: string;
  readonly year?: number;
  readonly description?: string;
  readonly runtime?: string;
  readonly genres: readonly string[];
  readonly subjects: readonly string[];
  readonly creators: readonly string[];
  readonly collections: readonly string[];
  readonly downloads: number;
  readonly itemSize: number;
  readonly addedDate?: string;
  readonly files: readonly ArchiveFile[];
}

/** Normalises a raw metadata record into the shape the app renders. */
export function normalizeItem(identifier: string, payload: ArchiveMetadata): ArchiveItem {
  const metadata = payload.metadata ?? {};
  const rawTitle = typeof metadata.title === 'string' ? metadata.title : identifier;
  const rawSubjects = asStringArray(metadata.subject);
  const subjects = cleanSubjects(rawSubjects, rawTitle);
  const declaredGenres = asStringArray(metadata.genre);
  const genres = declaredGenres.length > 0 ? declaredGenres : genresFromSubjects(rawSubjects);
  const creators = asStringArray(metadata.creator)
    .flatMap((entry) => entry.split(';'))
    .map((entry) => entry.trim())
    .filter(Boolean);

  return {
    identifier,
    title: rawTitle,
    year: parseYear(metadata.year ?? metadata.date) ?? parseYearFromTitle(rawTitle),
    description: cleanDescription(metadata.description),
    runtime: typeof metadata.runtime === 'string' ? metadata.runtime : undefined,
    genres,
    subjects: subjects.slice(0, 24),
    creators: creators.slice(0, 12),
    collections: asStringArray(metadata.collection),
    downloads: firstNumber(metadata.downloads) ?? 0,
    itemSize: firstNumber(metadata.item_size) ?? 0,
    addedDate: typeof metadata.addeddate === 'string' ? metadata.addeddate : undefined,
    files: normalizeFiles(payload.files),
  };
}

/** Normalises a search hit (which carries no file list) into the same shape. */
export function normalizeDoc(doc: ArchiveDoc): Omit<ArchiveItem, 'files'> {
  const rawTitle = doc.title ?? doc.identifier;
  const rawSubjects = asStringArray(doc.subject);
  const subjects = cleanSubjects(rawSubjects, rawTitle);
  const declaredGenres = asStringArray(doc.genre);
  const genres = declaredGenres.length > 0 ? declaredGenres : genresFromSubjects(rawSubjects);

  return {
    identifier: doc.identifier,
    title: rawTitle,
    year: parseYear(doc.year) ?? parseYearFromTitle(rawTitle),
    description: undefined,
    runtime: doc.runtime,
    genres,
    subjects: subjects.slice(0, 24),
    creators: asStringArray(doc.creator).slice(0, 12),
    collections: asStringArray(doc.collection),
    downloads: doc.downloads ?? 0,
    itemSize: doc.item_size ?? 0,
    addedDate: doc.addeddate,
  };
}
