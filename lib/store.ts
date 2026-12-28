'use client';

/**
 * The app's local persistence.
 *
 * Every feature owns its own key. That is deliberate: one feature can then
 * never change the shape of another's data, so a corrupt library can never
 * take the watch progress down with it.
 *
 *   reelhouse.list      the user's saved titles
 *   reelhouse.shelf     planned / watching / watched / dropped
 *   reelhouse.progress  resume points, per title or per episode
 *   reelhouse.journal   what was watched, and for how long
 *   reelhouse.prefs     player preferences (autoplay, quality, subtitles …)
 *
 * Writes are wrapped in try/catch: private browsing and a full quota must
 * degrade to "this session only", never to a crash. Every change dispatches a
 * DOM event so views re-render without polling, and a `storage` listener picks
 * up writes made by another window.
 */

import { useCallback, useEffect, useState } from 'react';
import type { MediaKind } from '@/lib/types';

const LIST_KEY = 'reelhouse.list';
const SHELF_KEY = 'reelhouse.shelf';
const PROGRESS_KEY = 'reelhouse.progress';
const JOURNAL_KEY = 'reelhouse.journal';
const PREFS_KEY = 'reelhouse.prefs';

const STORAGE_KEYS = [LIST_KEY, SHELF_KEY, PROGRESS_KEY, JOURNAL_KEY, PREFS_KEY];
let legacyStorageMigrated = false;

export type ShelfState = 'planned' | 'watching' | 'watched' | 'dropped';

export interface ProgressPoint {
  /** Seconds into the episode/movie. */
  readonly t: number;
  readonly dur: number;
  readonly at: number;
  readonly season?: number;
  readonly episode?: number;
  readonly episodeTitle?: string;
  /** Finished items advance the details-page play action to the next episode. */
  readonly completed?: boolean;
}

export interface JournalEntry {
  readonly key: string;
  readonly id: number;
  readonly kind: MediaKind;
  readonly title: string;
  readonly poster?: string | null;
  readonly season?: number;
  readonly episode?: number;
  watched: number;
  at: number;
}

export interface PlayerPrefs {
  /** Start playing as soon as an episode loads. */
  readonly autoplay: boolean;
  /** Roll into the next episode when one ends. */
  readonly autoNext: boolean;
  /** Preferred rendition height; 'auto' follows the bandwidth estimate. */
  readonly quality: string;
  /** Preferred subtitle language; null means "off". */
  readonly subtitleLanguage: string | null;
  readonly subtitleSize: 'small' | 'medium' | 'large';
  readonly playbackRate: number;
  readonly volume: number;
  readonly muted: boolean;
  /** How the picture sits in the player stage: contained (the stage is the
   *  video's own shape) or cropping to fill it edge to edge. */
  readonly fit: 'contain' | 'cover';
  /** Skip the opening credits. */
  readonly skipIntro: boolean;
  /** Skip the closing credits. */
  readonly skipOutro: boolean;
  /** Start in theater mode (wide player, art beside it). */
  readonly theater: boolean;
  /** Which provider to prefer when several answer. */
  readonly preferredProvider: string | null;
}

export const DEFAULT_PREFS: PlayerPrefs = {
  autoplay: true,
  autoNext: true,
  quality: 'auto',
  subtitleLanguage: null,
  subtitleSize: 'medium',
  playbackRate: 1,
  volume: 1,
  muted: false,
  fit: 'contain',
  skipIntro: false,
  skipOutro: false,
  theater: false,
  preferredProvider: null,
};

/* ------------------------------------------------------------------ */
/* Low-level storage                                                   */
/* ------------------------------------------------------------------ */

function migrateLegacyStorage(): void {
  if (legacyStorageMigrated || !window.reelhouseStore) return;
  legacyStorageMigrated = true;
  for (const key of STORAGE_KEYS) {
    try {
      const legacy = window.localStorage.getItem(key);
      // The backend creates only a missing key, so a slower app cannot replace
      // a newer value written by the other Electron app.
      if (legacy !== null) window.reelhouseStore.migrate(key, legacy);
    } catch {
      // An unavailable legacy origin must not prevent shared storage access.
    }
  }
}

function read<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    migrateLegacyStorage();
    const raw = window.reelhouseStore
      ? window.reelhouseStore.getItem(key)
      : window.localStorage.getItem(key);
    if (!raw) return fallback;
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    migrateLegacyStorage();
    if (window.reelhouseStore) window.reelhouseStore.setItem(key, JSON.stringify(value));
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private mode: this session keeps the value in memory only.
  }
}

function emit(name: string, detail?: unknown): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

/* ------------------------------------------------------------------ */
/* Preferences — synchronous, cached                                    */
/* ------------------------------------------------------------------ */

let prefsCache: PlayerPrefs | null = null;

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

/** Reads the remembered preferences. Safe during server rendering. */
export function getPrefs(): PlayerPrefs {
  if (prefsCache) return prefsCache;
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  const stored = read<Partial<PlayerPrefs>>(PREFS_KEY, {});
  prefsCache = {
    ...DEFAULT_PREFS,
    ...stored,
    volume: clampVolume(typeof stored.volume === 'number' ? stored.volume : 1),
    playbackRate: typeof stored.playbackRate === 'number' ? stored.playbackRate : 1,
    muted: Boolean(stored.muted),
    fit: stored.fit === 'cover' ? 'cover' : 'contain',
  };
  return prefsCache;
}

/** Writes one preference and notifies every listener. */
export function setPref<K extends keyof PlayerPrefs>(key: K, value: PlayerPrefs[K]): void {
  const next = { ...getPrefs(), [key]: value };
  prefsCache = next;
  write(PREFS_KEY, next);
  emit('reelhouse:prefs', { key, value });
}

/** Writes several preferences at once (one write, one event). */
export function setPrefs(patch: Partial<PlayerPrefs>): void {
  const next = { ...getPrefs(), ...patch };
  prefsCache = next;
  write(PREFS_KEY, next);
  emit('reelhouse:prefs', patch);
}

/* ------------------------------------------------------------------ */
/* List                                                                 */
/* ------------------------------------------------------------------ */

export function getList(): string[] {
  return read<string[]>(LIST_KEY, []);
}

export function isInList(id: string): boolean {
  return getList().includes(id);
}

export function toggleList(id: string): boolean {
  const list = getList();
  const index = list.indexOf(id);
  if (index >= 0) list.splice(index, 1);
  else list.unshift(id);
  write(LIST_KEY, list);
  emit('reelhouse:list', { id, inList: index < 0 });
  return index < 0;
}

/* ------------------------------------------------------------------ */
/* Shelf                                                                */
/* ------------------------------------------------------------------ */

export function getShelf(): Record<string, ShelfState> {
  return read<Record<string, ShelfState>>(SHELF_KEY, {});
}

export function setShelf(id: string, state: ShelfState | null): void {
  const shelf = getShelf();
  if (state === null) delete shelf[id];
  else shelf[id] = state;
  write(SHELF_KEY, shelf);
  emit('reelhouse:shelf', { id, state });
}

/* ------------------------------------------------------------------ */
/* Progress                                                             */
/* ------------------------------------------------------------------ */

export function getProgress(): Record<string, ProgressPoint> {
  return read<Record<string, ProgressPoint>>(PROGRESS_KEY, {});
}

export function getProgressFor(key: string): ProgressPoint | undefined {
  return getProgress()[key];
}

export function saveProgress(key: string, point: Omit<ProgressPoint, 'at'>): void {
  const progress = getProgress();
  progress[key] = { ...point, at: Date.now() };
  write(PROGRESS_KEY, progress);
  emit('reelhouse:progress', { key, point: progress[key] });
}

export function clearProgress(key: string): void {
  const progress = getProgress();
  delete progress[key];
  write(PROGRESS_KEY, progress);
  emit('reelhouse:progress', { key });
}

/* ------------------------------------------------------------------ */
/* Journal                                                              */
/* ------------------------------------------------------------------ */

const JOURNAL_CAP = 2000;

export function getJournal(): JournalEntry[] {
  return read<JournalEntry[]>(JOURNAL_KEY, []);
}

/** Records a watch. The same title on the same day is folded into one entry. */
export function journalWatch(entry: Omit<JournalEntry, 'at'>): void {
  const journal = getJournal();
  const day = new Date().toDateString();
  const existing = journal.find(
    (item) => item.key === entry.key && new Date(item.at).toDateString() === day,
  );
  if (existing) {
    existing.watched += entry.watched;
    existing.at = Date.now();
  } else {
    journal.unshift({ ...entry, at: Date.now() });
  }
  if (journal.length > JOURNAL_CAP) journal.length = JOURNAL_CAP;
  write(JOURNAL_KEY, journal);
  emit('reelhouse:journal', entry);
}

export function clearJournal(): void {
  write(JOURNAL_KEY, []);
  emit('reelhouse:journal', null);
}

/* ------------------------------------------------------------------ */
/* Privacy controls                                                     */
/* ------------------------------------------------------------------ */

/** Deletes every user-owned value from shared Electron or browser storage. */
export function clearAllLocalData(): void {
  if (typeof window === 'undefined') return;
  migrateLegacyStorage();
  for (const key of STORAGE_KEYS) {
    try {
      if (window.reelhouseStore) window.reelhouseStore.removeItem(key);
      window.localStorage.removeItem(key);
    } catch {
      // Continue deleting the remaining keys if one backend is unavailable.
    }
  }
  prefsCache = null;
  emit('reelhouse:list');
  emit('reelhouse:shelf');
  emit('reelhouse:progress');
  emit('reelhouse:journal', null);
  emit('reelhouse:prefs');
}

/* ------------------------------------------------------------------ */
/* React bindings                                                       */
/* ------------------------------------------------------------------ */

/** The preferences, re-rendered whenever one of them changes. */
export function usePrefs(): [PlayerPrefs, (patch: Partial<PlayerPrefs>) => void] {
  const [prefs, setLocal] = useState<PlayerPrefs>(() => getPrefs());

  useEffect(() => {
    const handler = () => setLocal(getPrefs());
    window.addEventListener('reelhouse:prefs', handler);
    window.addEventListener('storage', handler);
    return () => {
      window.removeEventListener('reelhouse:prefs', handler);
      window.removeEventListener('storage', handler);
    };
  }, []);

  const update = useCallback((patch: Partial<PlayerPrefs>) => {
    setPrefs(patch);
    setLocal(getPrefs());
  }, []);

  return [prefs, update];
}

/** The saved list, re-rendered whenever it changes. */
export function useList(): { list: string[]; toggle: (id: string) => void } {
  const [list, setList] = useState<string[]>([]);

  useEffect(() => {
    const handler = () => setList([...getList()]);
    handler();
    window.addEventListener('reelhouse:list', handler);
    window.addEventListener('storage', handler);
    return () => {
      window.removeEventListener('reelhouse:list', handler);
      window.removeEventListener('storage', handler);
    };
  }, []);

  const toggle = useCallback((id: string) => {
    toggleList(id);
  }, []);

  return { list, toggle };
}

/** Every progress point, newest first — the "continue watching" rail. */
export function useProgressMap(): Record<string, ProgressPoint> {
  const [progress, setProgress] = useState<Record<string, ProgressPoint>>({});

  useEffect(() => {
    const handler = () => setProgress({ ...getProgress() });
    handler();
    window.addEventListener('reelhouse:progress', handler);
    window.addEventListener('storage', handler);
    return () => {
      window.removeEventListener('reelhouse:progress', handler);
      window.removeEventListener('storage', handler);
    };
  }, []);

  return progress;
}
