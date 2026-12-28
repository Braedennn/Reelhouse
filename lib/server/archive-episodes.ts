// Turning an Archive item's file list into something a viewer can navigate.
//
// The Archive stores series as plain files whose names encode the episode
// ("Get Smart S01E01 (Mr. Big).mp4", "Green Acres Season 1/Green Acres - 001
// - Oliver Buys A Farm.mp4"). There is no episode table anywhere — the
// structure has to be read out of the names. This module is that reader.
//
// It is deliberately forgiving: a name it cannot parse still becomes an
// episode, in file order, because a series with unnamed episodes is still
// watchable. What it refuses to do is guess wildly — an ambiguous number is
// treated as a title, not an episode index.

import type { ArchiveFile } from '@/lib/server/archive';

export interface ArchiveEpisode {
  /** Stable id for this episode within its item. */
  readonly id: string;
  readonly number: number;
  readonly season: number;
  readonly title: string;
  /** The file name inside the Archive item — the best copy of the episode. */
  readonly file: string;
  /** Duration in seconds, when the Archive knows it. */
  readonly duration?: number;
  /** Width/height of the stored video, used to label the quality. */
  readonly width?: number;
  readonly height?: number;
  readonly size?: number;
  /** The closed-caption file that belongs to this episode, if any. */
  readonly subtitleFile?: string;
  /**
   * Other copies of the same episode.
   *
   * The Archive usually stores a film three or four times over — an h.264
   * re-encode, a plain MPEG4, a 512kb copy for slow lines. They are offered
   * to the resolver as separate servers, so the app can show a real quality
   * ladder instead of a single fixed file.
   */
  readonly alternatives?: readonly ArchiveFile[];
}

export interface ArchiveSeries {
  readonly episodes: readonly ArchiveEpisode[];
  readonly seasons: readonly number[];
  readonly isSeries: boolean;
}

/** Video containers the player can open directly. */
const VIDEO_EXTENSIONS = /\.(mp4|m4v|webm|mov|ogv)$/i;

/** Closed-caption sidecars the Archive ships. */
const SUBTITLE_EXTENSIONS = /\.(srt|vtt|txt)$/i;

/**
 * Ranks the copies of one episode.
 *
 * Two things decide it: whether Chromium can play the file at all, and
 * whether it is worth carrying over a connection. An h.264 re-encode wins
 * outright. A 6 GB 4K original loses to a 400 MB 720p derivative even though
 * it is "better" on paper — nobody seeks in a file that takes a minute to
 * open, and the app is about playing, not collecting.
 */
function scoreVideoFile(file: ArchiveFile): number {
  const name = file.name ?? '';
  const format = (file.format ?? '').toLowerCase();
  const extension = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? '';

  // The container has to be one Chromium can open.
  let score = 0;
  if (extension === 'mp4' || extension === 'm4v') score += 40;
  else if (extension === 'webm') score += 30;
  else if (extension === 'mov') score += 25;
  else if (extension === 'ogv') score += 10;

  // The codec decides whether the bytes are playable at all.
  if (format === 'h.264 ia' || format === 'h.264') score += 30;
  else if (format === 'mpeg4') score += 20;
  else if (format === '512kb mpeg4') score += 12;
  else if (format === 'ogg video') score += 5;
  else if (format === 'mpeg1' || format === 'cinepack' || format === 'divx') score -= 30;

  // A resolution nobody's connection can carry is a bad choice.
  const height = file.height ?? 0;
  if (height > 2160) score -= 40;
  else if (height > 1080) score -= 25;
  else if (height >= 480) score += 15;
  else if (height > 0) score -= 10;

  // Among equally good copies, the lighter one streams and seeks faster.
  const size = file.size ?? 0;
  score -= Math.min(18, Math.log10(Math.max(1, size)) * 2);

  return score;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^./\\]+$/, '');
}

function basename(name: string): string {
  const parts = name.split(/[/\\]/);
  return parts[parts.length - 1] ?? name;
}

/** "Show - 001 - Episode Name" → "Episode Name" */
function cleanTitle(raw: string): string {
  return raw
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reads season and episode numbers out of a file name.
 *
 * Handles the shapes that actually occur:
 *   "Get Smart S01E01 (Mr. Big)"      → S1 E1 "Mr. Big"
 *   "s01e01_EntertheLoneRanger"       → S1 E1 "Enter the Lone Ranger"
 *   "Green Acres - 001 - Oliver..."    → S1 E1 "Oliver..."
 *   "Series/Season 2/Ep 12 - Title"    → S2 E12 "Title"
 *   "Show 1x04 - Title"                → S1 E4 "Title"
 */
function parseEpisodePattern(name: string): { season: number; number: number; title: string } | null {
  const stem = stripExtension(basename(name));

  // S01E02 / s01.e02 / 1x02
  const seasonEpisode = stem.match(/(?:^|[^a-z0-9])s?(\d{1,2})[\s._-]*[xe](\d{1,3})(?![0-9])/i);
  if (seasonEpisode?.[1] && seasonEpisode[2]) {
    const season = Number.parseInt(seasonEpisode[1], 10);
    const number = Number.parseInt(seasonEpisode[2], 10);
    if (season >= 0 && number > 0) {
      let title = stem.slice((seasonEpisode.index ?? 0) + seasonEpisode[0].length);
      title = title.replace(/^[\s._\-–—:()[\]]+/, '');
      title = title.replace(/[\s._\-–—:()[\]]+$/, '');
      // "Get Smart S01E01 (Mr. Big)" → "Mr. Big"
      const paren = title.match(/^\(([^)]+)\)/);
      if (paren?.[1]) title = paren[1];
      return { season, number, title: cleanTitle(title) };
    }
  }

  // "Season 2" folder in the path, plus a bare "- 012 -" episode number.
  const seasonFolder = name.match(/[\/\\](?:season|series|s)[\s._-]*(\d{1,2})(?:[\/\\]|$)/i);
  const bareNumber = stem.match(/(?:^|[\s._\-–—])(\d{2,4})(?:[\s._\-–—]|$)/);
  if (bareNumber?.[1]) {
    const number = Number.parseInt(bareNumber[1], 10);
    if (number > 0 && number < 10000) {
      const season = seasonFolder?.[1] ? Number.parseInt(seasonFolder[1], 10) : 1;
      let title = stem.replace(bareNumber[0], ' ');
      title = title.replace(/^[\s._\-–—:()[\]]+/, '');
      title = title.replace(/[\s._\-–—:()[\]]+$/, '');
      return { season, number, title: cleanTitle(title) };
    }
  }

  return null;
}

/**
 * The name of the show, without the "Complete Series" decoration.
 *
 * The Archive files a series under its own name — "Green Acres Complete
 * Series" — but the episodes inside it are named after the show itself.
 * Matching the two needs the short form.
 */
function baseSeriesName(seriesTitle: string): string {
  const stripped = seriesTitle
    .replace(
      /\s*[-–—]?\s*\b(complete(?:\s+series)?|tv\s+show|series|full\s+series|the\s+complete\s+series)\b\s*$/i,
      '',
    )
    .trim();
  return stripped || seriesTitle;
}

/**
 * Removes a leading series name so the episode title reads cleanly.
 *
 * Both the full item name and the short show name are tried, because the two
 * rarely match exactly.
 */
function trimSeriesPrefix(title: string, seriesTitle: string): string {
  const candidates = [seriesTitle, baseSeriesName(seriesTitle)];

  for (const candidate of candidates) {
    const normalizedSeries = candidate.replace(/[^a-z0-9]+/gi, ' ').trim().toLowerCase();
    if (!normalizedSeries) continue;

    const normalizedTitle = title.replace(/[^a-z0-9]+/gi, ' ').trim().toLowerCase();
    if (!normalizedTitle.startsWith(normalizedSeries)) continue;

    const stripped = title.slice(candidate.length);
    const trimmed = stripped.replace(/^[\s._\-–—:()[\]]+/, '').trim();
    if (trimmed.length > 0) return trimmed;
  }

  return title;
}

/** Tidies a parsed episode title. */
function cleanEpisodeTitle(raw: string, seriesTitle: string): string {
  let title = raw.replace(/_+/g, ' ').trim();

  // A run of dashes or underscores reads as one separator.
  title = title.replace(/\s*[-–—_]\s*[-–—_]\s*/g, ' - ');
  title = title.replace(/\s*[-–—_]\s*[-–—_]\s*/g, ' - ');

  title = trimSeriesPrefix(title, seriesTitle);

  // Any separator left standing at either end goes.
  title = title.replace(/^[\s._\-–—:()[\]]+/, '').replace(/[\s._\-–—:()[\]]+$/, '');
  // A half-open bracket is worse than none: "(TV Rip" left over from
  // "(TV Rip)" reads as a mistake.
  title = title.replace(/\s*\(([^()]*)$/, ' $1').trim();
  title = title.replace(/\s{2,}/g, ' ').trim();

  return title;
}

/**
 * Groups an item's files into episodes.
 *
 * A film arrives as a single video file and comes back as one episode in
 * season 1. A series arrives as dozens and comes back in order, with the
 * season and number read out of the file names.
 */
export function buildSeries(
  itemTitle: string,
  files: readonly ArchiveFile[],
): ArchiveSeries {
  const videos = files.filter((file) => VIDEO_EXTENSIONS.test(file.name ?? ''));
  const subtitles = files.filter((file) => SUBTITLE_EXTENSIONS.test(file.name ?? ''));

  if (videos.length === 0) {
    return { episodes: [], seasons: [], isSeries: false };
  }

  // One video per item is a film, whatever its name says.
  if (videos.length === 1) {
    const only = videos[0];
    if (!only) return { episodes: [], seasons: [], isSeries: false };
    const parsed = parseEpisodePattern(only.name);
    const subtitle = findSubtitle(subtitles, only.name);
    return {
      isSeries: false,
      seasons: [1],
      episodes: [
        {
          id: `${itemTitle}:1`,
          number: 1,
          season: 1,
          title: cleanEpisodeTitle(parsed?.title || itemTitle, itemTitle),
          file: only.name,
          duration: parseLength(only.length),
          width: only.width,
          height: only.height,
          size: only.size,
          subtitleFile: subtitle?.name,
        },
      ],
    };
  }

  // Several videos: a series. Rank them, keep the best copy of each.
  interface Candidate {
    readonly file: ArchiveFile;
    readonly parsed: { season: number; number: number; title: string } | null;
  }

  const candidates: Candidate[] = videos.map((file) => ({
    file,
    parsed: parseEpisodePattern(file.name),
  }));

  // Group by (season, number) when the names carry one; otherwise by the
  // cleaned stem, which collapses "ep 1" / "ep 1 (alternate)" style copies.
  const groups = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const key = candidate.parsed
      ? `s${candidate.parsed.season}e${candidate.parsed.number}`
      : `raw:${stripExtension(basename(candidate.file.name)).toLowerCase()}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(candidate);
    else groups.set(key, [candidate]);
  }

  const episodes: ArchiveEpisode[] = [];
  for (const bucket of groups.values()) {
    // Rank every copy of this episode, then keep the best one and remember
    // the others as alternative renditions.
    const ranked = [...bucket].sort(
      (a, b) => scoreVideoFile(b.file) - scoreVideoFile(a.file),
    );
    const best = ranked[0];
    if (!best) continue;

    const parsed = best.parsed;
    const subtitle = findSubtitle(subtitles, best.file.name);
    episodes.push({
      id: `${itemTitle}:${best.file.name}`,
      number: parsed?.number ?? episodes.length + 1,
      season: parsed?.season ?? 1,
      title: cleanEpisodeTitle(
        parsed?.title || stripExtension(basename(best.file.name)),
        itemTitle,
      ),
      file: best.file.name,
      duration: parseLength(best.file.length),
      width: best.file.width,
      height: best.file.height,
      size: best.file.size,
      subtitleFile: subtitle?.name,
      alternatives: ranked.slice(1, 4).map((entry) => entry.file),
    });
  }

  episodes.sort((a, b) => {
    if (a.season !== b.season) return a.season - b.season;
    return a.number - b.number;
  });

  const seasons = Array.from(new Set(episodes.map((episode) => episode.season))).sort((a, b) => a - b);
  return { episodes, seasons, isSeries: episodes.length > 1 || seasons.length > 1 };
}

/**
 * Finds the closed-caption file that belongs to a video.
 *
 * The Archive names them after the episode ("... - 001 - Oliver Buys A
 * Farm.cc5.txt") or after the video with a different extension.
 *
 * Empty files are skipped. Plenty of Archive items carry caption
 * placeholders that were never filled in, and offering a viewer a track with
 * nothing in it is worse than offering no track at all.
 */
function findSubtitle(
  subtitles: readonly ArchiveFile[],
  videoName: string,
): ArchiveFile | undefined {
  const videoStem = stripExtension(basename(videoName)).toLowerCase();
  const videoPath = videoName.toLowerCase();

  let best: ArchiveFile | undefined;
  let bestScore = -1;

  for (const subtitle of subtitles) {
    // A caption file with no bytes in it is a placeholder, not a track.
    if ((subtitle.size ?? 0) <= 0) continue;

    const name = (subtitle.name ?? '').toLowerCase();
    const stem = stripExtension(basename(name));
    const subtitleStem = stem.replace(/\.(cc\d|srt|vtt|txt)$/i, '').replace(/\.[^.]+$/, '');

    let score = 0;
    if (name.includes(videoPath)) score += 50;
    if (subtitleStem === videoStem) score += 40;
    if (stem.startsWith(videoStem)) score += 25;
    if (stem.includes(videoStem)) score += 15;
    // Same folder, same prefix — the common case.
    if (
      subtitle.name?.split(/[/\\]/).slice(0, -1).join('/') ===
      videoName.split(/[/\\]/).slice(0, -1).join('/')
    ) {
      score += 10;
    }
    // A real subtitle format beats a proprietary text sidecar.
    if (/\.(srt|vtt)$/i.test(subtitle.name ?? '')) score += 12;
    else if (/\.cc\d\.txt$/i.test(subtitle.name ?? '')) score += 6;

    if (score > bestScore) {
      bestScore = score;
      best = subtitle;
    }
  }

  return bestScore >= 15 ? best : undefined;
}

/** Archive stores lengths as "1520.14" seconds. */
export function parseLength(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * The scrub-preview frame for an episode.
 *
 * The Archive stores its preview frames under a "<item>.thumbs" folder,
 * mirroring the path of the file they came from, with a frame counter
 * appended. The first frame is a good stand-in for a poster when an episode
 * has no artwork of its own.
 */
export function thumbnailUrl(identifier: string, episode: ArchiveEpisode): string | undefined {
  const base = episode.file.split(/[/\\]/).pop() ?? episode.file;
  const stem = base.replace(/\.[^.]+$/, '');
  const folder = episode.file.includes('/')
    ? episode.file.slice(0, episode.file.lastIndexOf('/'))
    : '';
  const path = [`${identifier}.thumbs`, folder, `${stem}_000001.jpg`].filter(Boolean).join('/');
  return `https://archive.org/download/${encodeURIComponent(identifier)}/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
}
