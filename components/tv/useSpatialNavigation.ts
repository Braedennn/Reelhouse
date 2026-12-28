'use client';

// The D-pad engine.
//
// A TV app is navigated with five keys: four directions and select. This
// hook turns the arrow keys into spatial movement over every element that
// carries `data-tv-focus`, scored the way every TV UI does it — distance
// along the pressed axis, with a penalty for being off-axis, so a row of
// cards moves sideways along the row and jumps between rows only when
// nothing is beside you.
//
// Enter activates the focused element, Backspace/Escape goes back, and the
// selection is remembered across route changes so navigation feels like
// moving through one surface rather than a series of pages.

import * as React from 'react';

/** How far off-axis a candidate may sit and still be considered aligned. */
const ALIGN_SLACK = 0.35;
/** Movement below this many pixels is treated as noise, not a direction. */
const DEAD_ZONE = 8;

const DIRECTION_KEYS: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

interface Candidate {
  readonly element: HTMLElement;
  readonly rect: DOMRect;
}

function visibleCandidates(): Candidate[] {
  return [...document.querySelectorAll<HTMLElement>('[data-tv-focus]:not([disabled])')]
    .filter((element) => {
      if (element.hasAttribute('data-tv-disabled')) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    })
    .map((element) => ({ element, rect: element.getBoundingClientRect() }));
}

function center(rect: DOMRect): { x: number; y: number } {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * The best element in `direction` from `from`, or null when there is none.
 *
 * Aligned candidates (overlapping on the cross axis, or nearly so) win over
 * merely closer ones; among the aligned, the nearest wins.
 */
function pickCandidate(
  from: DOMRect,
  direction: 'up' | 'down' | 'left' | 'right',
  candidates: readonly Candidate[],
): HTMLElement | null {
  const fromCenter = center(from);
  let best: { element: HTMLElement; score: number } | null = null;

  for (const candidate of candidates) {
    const to = center(candidate.rect);
    const dx = to.x - fromCenter.x;
    const dy = to.y - fromCenter.y;

    const along = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
    if (along <= DEAD_ZONE) continue;

    // Cross-axis offset: misaligned candidates are heavily penalised so a
    // row never steals focus from the element directly beside you.
    const cross = direction === 'left' || direction === 'right' ? dy : dx;
    const aligned = Math.abs(cross) <= Math.max(from.height, from.width) * ALIGN_SLACK;
    const score = along + (aligned ? 0 : Math.abs(cross) * 4);

    if (!best || score < best.score) best = { element: candidate.element, score };
  }

  return best?.element ?? null;
}

/** Remembers the selection across route changes. */
let lastFocusKey: string | null = null;

export interface SpatialNavigation {
  /** Focus the first selectable element (or the remembered one). */
  readonly focusFirst: () => void;
}

export function useSpatialNavigation(): SpatialNavigation {
  const focusElement = React.useCallback((element: HTMLElement) => {
    element.focus({ preventScroll: true });
    // The spotlight is taller than the viewport's comfort zone: landing on
    // it scrolls the page to the very top so its buttons are all reachable,
    // instead of part-visible under the rows.
    const onHero = element.closest('[data-tv-hero]') !== null;
    if (onHero) {
      const scroller = element.closest('main') ?? document.scrollingElement ?? document.documentElement;
      scroller.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      // scroll-margin (set in globals.css) gives every focused item air
      // above and below, so a card never sits flush against a screen edge.
      element.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    lastFocusKey = element.getAttribute('data-focus-key');
  }, []);

  const focusFirst = React.useCallback(() => {
    const candidates = visibleCandidates();
    // Rail memory is page-scoped: the rail item that matters on the page
    // just landed on is that page's own, not the one from wherever the
    // viewer left — so a remembered rail key counts as no memory, and the
    // page's autofocus (its rail item, or its own primary action) decides.
    const remembered = lastFocusKey && !lastFocusKey.startsWith('rail-')
      ? candidates.find((candidate) => candidate.element.getAttribute('data-focus-key') === lastFocusKey)
      : undefined;
    const preferred = remembered ?? candidates.find((candidate) =>
      candidate.element.hasAttribute('data-tv-autofocus'),
    );
    if (preferred) focusElement(preferred.element);
    else if (candidates.length > 0) focusElement(candidates[0]!.element);
  }, [focusElement]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Never fight a text field: while typing, the arrows and Enter belong
      // to the caret. Pressing down leaves the field for the content below.
      const active = document.activeElement;
      const inField =
        active instanceof HTMLElement &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
      if (inField && event.key !== 'Escape' && event.key !== 'ArrowDown') return;

      const direction = DIRECTION_KEYS[event.key];
      if (!direction) {
        if (event.key === 'Enter' && active instanceof HTMLElement && active.hasAttribute('data-tv-focus')) {
          event.preventDefault();
          active.click();
        }
        return;
      }

      const candidates = visibleCandidates();
      if (candidates.length === 0) return;
      const from = active instanceof HTMLElement && active.hasAttribute('data-tv-focus')
        ? active.getBoundingClientRect()
        : candidates[0]!.rect;

      const next = pickCandidate(from, direction, candidates);
      if (next) {
        event.preventDefault();
        focusElement(next);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [focusElement]);

  // The remembered selection is restored by the shell on every navigation,
  // so it lives in focusFirst rather than in an effect here.

  return { focusFirst };
}