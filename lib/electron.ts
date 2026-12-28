'use client';

/**
 * The Electron bridge.
 *
 * The preload script exposes `window.reelhouseWindow` when the app runs
 * inside Electron. Every accessor here degrades to a no-op in the browser, so
 * the same renderer runs in both without a single conditional at the call
 * site.
 */

export interface WindowBridge {
  minimize: () => void;
  toggleMaximize: () => void;
  close: () => void;
  onState: (listener: (state: { maximized: boolean }) => void) => () => void;
}

declare global {
  interface Window {
    reelhouseWindow?: WindowBridge;
  }
}

export function windowBridge(): WindowBridge | null {
  if (typeof window === 'undefined') return null;
  return window.reelhouseWindow ?? null;
}

export function isElectron(): boolean {
  return windowBridge() !== null;
}
