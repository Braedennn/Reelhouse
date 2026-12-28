'use client';

/** A small WebVTT helper for the player: shifting cue times. */

const TIMING = /(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})/g;

function toSeconds(stamp: string): number {
  const match = stamp.match(/^(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})$/);
  if (!match) return 0;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  const millis = Number(match[4] ?? 0);
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

function fromSeconds(total: number): string {
  const safe = Math.max(0, total);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const millis = Math.round((safe - Math.floor(safe)) * 1000);
  const pad = (value: number, length = 2) => String(value).padStart(length, '0');
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`
    : `${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`;
}

/**
 * Moves every cue in a WebVTT file by `offset` seconds.
 *
 * The text is only touched on timing lines, so a cue whose own text happens
 * to look like a timestamp is left alone.
 */
export function shiftVtt(text: string, offset: number): string {
  if (!offset) return text;
  return text.replace(
    TIMING,
    (_stamp, hours: string | undefined, minutes: string, seconds: string, millis: string) => {
      const total = toSeconds(`${hours ?? ''}${minutes}:${seconds}.${millis}`);
      return fromSeconds(total + offset);
    },
  );
}

/** The first cue start in a file — used to place the offset control. */
export function firstCueStart(text: string): number | null {
  const match = text.match(/(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}\s*-->/);
  if (!match) return null;
  return toSeconds(match[0].replace(/\s*-->$/, ''));
}
