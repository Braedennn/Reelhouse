// Shared quality-ladder rules. Width defines the class so a scope film at
// 1920×800 is correctly treated as 1080p rather than as an 800p stream.

export interface QualityDimensions {
  readonly width?: number;
  readonly height?: number;
  readonly bitrate?: number;
}

export interface QualityLevelLike extends QualityDimensions {
  readonly index: number;
}

export function qualityValue(quality: string): number {
  const value = Number.parseInt(quality, 10);
  return Number.isFinite(value) ? value : 0;
}

export function qualityLabel({ width = 0, height = 0, bitrate = 0 }: QualityDimensions): string {
  if (width >= 3800) return '2160p';
  if (width >= 2500) return '1440p';
  if (width >= 1900) return '1080p';
  if (width >= 1200) return '720p';
  if (width >= 700) return '480p';
  if (width >= 480) return '360p';

  if (height >= 2000) return '2160p';
  if (height >= 1400) return '1440p';
  if (height >= 1000) return '1080p';
  if (height >= 700) return '720p';
  if (height >= 450) return '480p';
  if (height >= 300) return '360p';
  if (height > 0) return `${height}p`;
  if (bitrate > 0) return `${Math.round(bitrate / 1000)} kbps`;
  return 'auto';
}

export function compareQualityLevels(a: QualityLevelLike, b: QualityLevelLike): number {
  return (
    qualityValue(qualityLabel(b)) - qualityValue(qualityLabel(a)) ||
    (b.width ?? 0) - (a.width ?? 0) ||
    (b.height ?? 0) - (a.height ?? 0) ||
    (b.bitrate ?? 0) - (a.bitrate ?? 0)
  );
}

/** Auto chooses the best starting rung; a preference is a quality ceiling. */
export function selectQualityLevel<T extends QualityLevelLike>(
  levels: readonly T[],
  preferredQuality = 'auto',
): T | undefined {
  const ordered = [...levels].sort(compareQualityLevels);
  if (ordered.length === 0) return undefined;
  const wanted = qualityValue(preferredQuality);
  if (wanted <= 0) return ordered[0];
  return ordered.find((level) => qualityValue(qualityLabel(level)) <= wanted) ?? ordered[ordered.length - 1];
}
