import type { ProviderAudioTrack } from '@/lib/server/providers/types';

function normalizeLanguage(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replaceAll('_', '-');
}

export function isEnglishAudio(language: string | undefined, label = ''): boolean {
  const normalized = normalizeLanguage(language);
  const knownLanguage = normalized && !/^(?:und|unk|unknown|mis|zxx|null|none)(?:-|$)/.test(normalized);
  if (knownLanguage) {
    return normalized === 'english'
      || normalized === 'en'
      || normalized === 'eng'
      || normalized.startsWith('en-')
      || normalized.startsWith('eng-');
  }
  return /\benglish\b|^(?:en|eng)(?:[-_ ]|$)/i.test(label);
}

export function isForeignAudio(language: string | undefined, label = ''): boolean {
  if (isEnglishAudio(language, label)) return false;
  const normalized = normalizeLanguage(language);
  if (normalized && !/^(?:und|unk|unknown|mis|zxx|null|none)(?:-|$)/.test(normalized)) return true;
  return /\b(?:spanish|espanol|castellano|hindi|tamil|telugu|french|german|portuguese|italian|russian|japanese|korean|chinese|mandarin|arabic|bengali|malayalam|kannada|marathi|punjabi|urdu|thai|vietnamese|indonesian|turkish|polish)\b/i.test(label);
}

export function attributes(line: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi)) {
    const key = match[1]?.toUpperCase();
    if (!key) continue;
    const raw = match[2] ?? '';
    result[key] = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  }
  return result;
}

/** Returns the master's declared audio renditions, not subtitle tracks. */
export function hlsAudioTracks(body: string): ProviderAudioTrack[] {
  const tracks: ProviderAudioTrack[] = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.toUpperCase().startsWith('#EXT-X-MEDIA:')) continue;
    const values = attributes(line.slice(line.indexOf(':') + 1));
    if (values.TYPE?.toUpperCase() !== 'AUDIO') continue;
    const language = normalizeLanguage(values.LANGUAGE) || 'und';
    const label = values.NAME?.trim() || (language === 'und' ? 'Unknown' : language.toUpperCase());
    tracks.push({
      id: values.URI || values['GROUP-ID'] || `audio-${tracks.length}`,
      label,
      language,
      channels: values.CHANNELS?.split('/')[0],
    });
  }
  return tracks;
}

interface LanguageTrack {
  readonly language?: string;
  readonly label?: string;
}

/** Unknown language remains playable when no better information exists. */
export function englishIndex(tracks: readonly LanguageTrack[]): number {
  const english = (track: LanguageTrack) => isEnglishAudio(track.language, track.label);
  const main = tracks.findIndex(track => english(track)
    && !/commentary|audio description|descriptive|\bAD\b/i.test(track.label ?? ''));
  return main >= 0 ? main : tracks.findIndex(english);
}

export function foreignOnly(tracks: readonly LanguageTrack[]): boolean {
  return tracks.length > 0 && tracks.every(track => isForeignAudio(track.language, track.label));
}
