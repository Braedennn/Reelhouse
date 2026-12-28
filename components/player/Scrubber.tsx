'use client';

/**
 * The timeline.
 *
 * Shows what has been watched, what has been buffered and where the pointer
 * is. Dragging scrubs a preview and commits on release — seeking on every
 * pointer move would make the video stutter on the way there.
 *
 * Chapters are drawn as tick marks so a scene break is visible in the bar
 * itself, not just in the menu.
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

export interface Chapter {
  readonly start: number;
  readonly end: number;
  readonly title: string;
}

interface ScrubberProps {
  readonly duration: number;
  readonly currentTime: number;
  /** Seconds already buffered ahead of the playhead. */
  readonly buffered: number;
  readonly chapters?: readonly Chapter[];
  readonly onSeek: (time: number) => void;
  readonly disabled?: boolean;
  readonly label?: string;
}

function percent(value: number, duration: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(100, Math.max(0, (value / duration) * 100));
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
}

export function Scrubber({
  duration,
  currentTime,
  buffered,
  chapters,
  onSeek,
  disabled,
  label,
}: ScrubberProps) {
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [preview, setPreview] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<number | null>(null);

  const shown = preview ?? currentTime;
  const playedPercent = percent(shown, duration);
  const bufferedPercent = percent(currentTime + buffered, duration);

  const timeAt = React.useCallback(
    (clientX: number): number => {
      const track = trackRef.current;
      if (!track || duration <= 0) return 0;
      const box = track.getBoundingClientRect();
      const ratio = (clientX - box.left) / Math.max(1, box.width);
      return Math.min(duration, Math.max(0, ratio * duration));
    },
    [duration],
  );

  const commit = React.useCallback(
    (clientX: number) => {
      if (disabled) return;
      onSeek(timeAt(clientX));
    },
    [disabled, onSeek, timeAt],
  );

  const onPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || duration <= 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      setPreview(timeAt(event.clientX));
    },
    [disabled, duration, timeAt],
  );

  const onPointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const value = timeAt(event.clientX);
      setHover(value);
      if (dragging) setPreview(value);
    },
    [dragging, timeAt],
  );

  const onPointerUp = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // The capture may already be gone.
      }
      setDragging(false);
      commit(event.clientX);
      setPreview(null);
    },
    [commit, dragging],
  );

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      const step = event.shiftKey ? 30 : 5;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        onSeek(Math.min(duration, currentTime + step));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onSeek(Math.max(0, currentTime - step));
      } else if (event.key === 'Home') {
        event.preventDefault();
        onSeek(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        onSeek(duration);
      }
    },
    [currentTime, disabled, duration, onSeek],
  );

  const tooltipValue = dragging ? preview : hover;

  return (
    <div
      ref={trackRef}
      className={cn(
        'group/scrub relative flex h-4 w-full cursor-pointer items-center',
        disabled && 'cursor-default opacity-60',
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onKeyDown={onKeyDown}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label ?? 'Seek'}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, Math.round(duration))}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={`${formatClock(shown)} of ${formatClock(duration)}`}
    >
      {/* The rail thickens on hover — a small, constant cue. */}
      <div className="relative h-[3px] w-full overflow-visible rounded-full bg-void-600 transition-all duration-200 group-hover/scrub:h-[5px]">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-void-500"
          style={{ width: `${bufferedPercent}%` }}
        />
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-gold"
          style={{ width: `${playedPercent}%` }}
        />

        {chapters && chapters.length > 0 ? (
          <div className="pointer-events-none absolute inset-0">
            {chapters.map((chapter) => (
              <span
                key={`${chapter.start}-${chapter.title}`}
                className="absolute top-0 h-full w-px bg-void/80"
                style={{ left: `${percent(chapter.start, duration)}%` }}
              />
            ))}
          </div>
        ) : null}

        {/* The playhead. */}
        <span
          className={cn(
            'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gold shadow-[0_0_0_4px_rgba(242,180,65,0.16)] transition-transform duration-150',
            dragging ? 'h-3.5 w-3.5' : 'h-3 w-3 group-hover/scrub:h-3.5 group-hover/scrub:w-3.5',
          )}
          style={{ left: `${playedPercent}%` }}
        />
      </div>

      {tooltipValue !== null && duration > 0 ? (
        <div
          className="pointer-events-none absolute -top-8 z-30 -translate-x-1/2 rounded-md border border-edge bg-void-900 px-2 py-1 font-mono text-[11px] tabular-nums text-ink-100 shadow-menu"
          style={{ left: `${percent(tooltipValue, duration)}%` }}
        >
          {formatClock(tooltipValue)}
        </div>
      ) : null}
    </div>
  );
}
