// Subtitles.
//
// Two jobs: fetch the subtitle file with whatever Referer its host demands,
// and make sure the result is something a browser can attach to a <track>.
//
// WebVTT is the only subtitle format a browser accepts. Providers hand out
// SRT about as often as VTT, so SRT is converted here rather than in the
// player.

import { upstreamText } from '@/lib/server/upstream';

const TIMEOUT_MS = 8_000;

export interface SubtitleResult {
  readonly status: number;
  readonly body: string;
  readonly contentType: string;
}

/** Turns SRT into WebVTT. A file that already is VTT is left alone. */
export function toWebVtt(input: string): string {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/^\s*WEBVTT/i.test(text)) return text;

  const lines = text.split('\n');
  const out: string[] = ['WEBVTT', ''];
  let index = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';

    // A blank line separates cues; a numeric index line is skipped.
    if (!line.trim()) continue;
    if (/^\d+$/.test(line.trim())) continue;

    const timing = line.match(
      /(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3})(.*)/,
    );
    if (!timing) continue;

    const start = normaliseTime(timing[1] ?? '');
    const end = normaliseTime(timing[2] ?? '');
    const settings = (timing[3] ?? '').trim();

    index += 1;
    out.push(`${index}`);
    out.push(`${start} --> ${end}${settings ? ` ${settings}` : ''}`);

    // The cue text runs until the next timing line.
    let cursor = i + 1;
    while (cursor < lines.length) {
      const textLine = lines[cursor] ?? '';
      if (/^\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->/.test(textLine)) break;
      out.push(textLine);
      cursor += 1;
    }
    out.push('');
    i = cursor - 1;
  }

  return out.join('\n');
}

/** "00:01:02,500" → "00:01:02.500" — VTT wants a dot. */
function normaliseTime(value: string): string {
  return value.replace(',', '.');
}

export async function fetchSubtitle(
  url: string,
  referer?: string,
  headers?: Record<string, string>,
): Promise<SubtitleResult> {
  const requestHeaders: Record<string, string> = {
    accept: 'text/vtt,application/x-subrip,text/plain,*/*',
    ...headers,
  };
  if (referer) requestHeaders.referer = referer;

  try {
    const response = await upstreamText(url, {
      headers: requestHeaders,
      timeoutMs: TIMEOUT_MS,
      retries: 0,
    });
    if (response.status < 200 || response.status >= 300) {
      return { status: response.status, body: '', contentType: 'text/vtt; charset=utf-8' };
    }
    return {
      status: 200,
      body: toWebVtt(response.body),
      contentType: 'text/vtt; charset=utf-8',
    };
  } catch {
    return { status: 504, body: '', contentType: 'text/vtt; charset=utf-8' };
  }
}
