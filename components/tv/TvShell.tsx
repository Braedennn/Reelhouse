'use client';

// The TV shell: a quiet picture-house rail with warm glass, champagne light
// and a velvet-red note. Navigation stays at the edge; the picture owns the room.

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Film, Home, LibraryBig, Search, Settings2, Tv } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTvPath } from '@/lib/tv-path';
import { useSpatialNavigation } from './useSpatialNavigation';

if (typeof window !== 'undefined') {
  // A television wakes at the top of a screen, not where the WebView's last
  // page happened to be scrolled. Set this before React mounts.
  window.history.scrollRestoration = 'manual';
}

const RAIL = [
  { href: '/tv', label: 'Home', icon: Home },
  { href: '/tv/search', label: 'Search', icon: Search },
  { href: '/tv/browse/movie', label: 'Films', icon: Film },
  { href: '/tv/browse/tv', label: 'Shows', icon: Tv },
  { href: '/tv/library', label: 'Library', icon: LibraryBig },
  { href: '/tv/settings', label: 'Settings', icon: Settings2 },
] as const;

/** The focus language every TV surface shares: cream ring, warm projector glow. */
export function tvFocus(...classes: (string | false | undefined)[]): string {
  return cn(
    'outline-none transition-all duration-300 ease-out-expo',
    'focus:ring-2 focus:ring-ivory focus:ring-offset-4 focus:ring-offset-night-950',
    'focus:shadow-[0_22px_60px_-18px_rgba(0,0,0,0.95),0_0_38px_-12px_rgba(215,183,122,0.42)]',
    ...classes,
  );
}

export function TvRailMark({ compact = false }: { readonly compact?: boolean }) {
  return (
    <span
      className={cn(
        'relative grid shrink-0 place-items-center overflow-clip rounded-full bg-[radial-gradient(circle_at_30%_24%,#F7E7C3_0%,#D7B77A_46%,#A57B3F_100%)] shadow-[0_10px_28px_-9px_rgba(215,183,122,0.65),inset_0_1px_0_rgba(255,255,255,0.35)] ring-1 ring-[#F5E4C2]/30',
        compact ? 'h-9 w-9' : 'h-10 w-10',
      )}
    >
      <svg viewBox="0 0 40 40" aria-hidden="true" className="h-full w-full">
        <circle cx="20" cy="20" r="17.8" fill="none" stroke="#6F4D25" strokeOpacity="0.36" strokeWidth="0.9" />
        {[
          [29.8, 20],
          [24.9, 28.49],
          [15.1, 28.49],
          [10.2, 20],
          [15.1, 11.51],
          [24.9, 11.51],
        ].map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2.85" fill="#24141C" />
        ))}
        <circle cx="20" cy="20" r="4.35" fill="#24141C" />
        <circle cx="20" cy="20" r="1.35" fill="#D7B77A" />
      </svg>
    </span>
  );
}

export function TvShell({ children }: { children: React.ReactNode }) {
  const nextPathname = usePathname();
  const androidPath = useTvPath();
  const pathname = androidPath || nextPathname || '/tv';
  const router = useRouter();
  const { focusFirst } = useSpatialNavigation();

  const resetScreen = React.useCallback(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const root = document.querySelector<HTMLElement>('[data-tv-root]');
    const main = document.querySelector<HTMLElement>('[data-tv-main]');
    if (root) {
      root.scrollTop = 0;
      root.scrollLeft = 0;
    }
    if (main) {
      main.scrollTop = 0;
      main.scrollLeft = 0;
    }
  }, []);

  const watching = pathname.startsWith('/tv/watch');
  const railOwnsFocus =
    !pathname.startsWith('/tv/search') && !/^\/tv\/title\//.test(pathname) && !watching;

  React.useEffect(() => {
    let tries = 0;
    let stopped = false;
    const stop = () => {
      stopped = true;
    };
    const attempt = () => {
      if (stopped || tries > 55) return;
      tries += 1;
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.hasAttribute('data-tv-autofocus')) {
        stopped = true;
        return;
      }
      focusFirst();
      window.setTimeout(attempt, 150);
    };
    window.setTimeout(attempt, 80);
    window.addEventListener('keydown', stop, { once: true });
    return () => {
      stopped = true;
      window.removeEventListener('keydown', stop);
    };
  }, [pathname, focusFirst]);

  // New routes open at the top of the screen. The WebView can restore a
  // previous scroll after the first paint, so reset before paint and once
  // more after layout; a page-show reset catches a restored Capacitor session.
  React.useLayoutEffect(() => {
    const userEvents = ['keydown', 'pointerdown', 'touchstart', 'wheel'] as const;
    let pinTimer = 0;
    const releasePin = () => {
      if (!pinTimer) return;
      window.clearInterval(pinTimer);
      pinTimer = 0;
      for (const name of userEvents) window.removeEventListener(name, releasePin);
    };

    resetScreen();
    const frame = window.requestAnimationFrame(resetScreen);
    const settle = window.setTimeout(resetScreen, 180);
    // Android WebView can re-apply its remembered scroll after a route has
    // painted. Hold the new screen at its top until the viewer takes over.
    const deadline = Date.now() + 9_000;
    for (const name of userEvents) {
      window.addEventListener(name, releasePin, { once: true, passive: true });
    }
    pinTimer = window.setInterval(() => {
      if (Date.now() >= deadline) {
        releasePin();
        return;
      }
      resetScreen();
    }, 50);
    window.addEventListener('pageshow', resetScreen);
    return () => {
      releasePin();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      window.removeEventListener('pageshow', resetScreen);
    };
  }, [pathname, resetScreen]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Backspace' && event.key !== 'Escape') return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      if (pathname === '/tv') {
        router.push('/');
        return;
      }
      const watch = pathname.match(/^\/tv\/watch\/(movie|tv)\/(tt\d+)/);
      if (watch) {
        router.push(`/tv/title/${watch[1]}/${watch[2]}`);
        return;
      }
      router.back();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [pathname, router]);

  if (watching) {
    return <div className="h-screen w-screen bg-night-950">{children}</div>;
  }

  return (
    <div data-tv-root className="flex h-screen w-screen overflow-clip bg-night-950">
      {/* ---------- The picture-house rail ---------- */}
      <nav className="relative flex w-[208px] shrink-0 flex-col overflow-clip border-r border-white/[0.07] bg-[#0E0A0D] px-4 pb-4 pt-5">
        <div className="pointer-events-none absolute -left-20 top-10 h-64 w-64 rounded-full bg-volt/[0.08] blur-3xl" />
        <div className="pointer-events-none absolute -right-24 bottom-8 h-64 w-64 rounded-full bg-signal/[0.1] blur-3xl" />

        <div className="app-drag relative z-10 mb-6 flex h-10 items-center">
          <Link href="/tv" className="flex items-center gap-2.5">
            <TvRailMark />
            <span className="flex flex-col">
              <span className="font-display text-[15px] font-bold leading-none tracking-[0.13em] text-ivory">
                REELHOUSE
              </span>
              <span className="mt-1.5 font-display text-[7.5px] font-medium uppercase tracking-[0.21em] text-ivory/40">
                Private screening
              </span>
            </span>
          </Link>
        </div>

        <div className="relative z-10 mb-3 flex items-center gap-3 px-2">
          <span className="font-display text-[10px] font-semibold uppercase tracking-[0.16em] text-ivory/32">Explore</span>
          <span className="tv-hairline h-px flex-1" />
        </div>

        <div className="relative z-10 flex flex-col gap-1">
          {RAIL.map((item) => {
            const active =
              item.href === '/tv'
                ? pathname === '/tv'
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                data-tv-focus
                data-focus-key={`rail-${item.href}`}
                data-tv-autofocus={active && railOwnsFocus ? '' : undefined}
                className={cn(
                  tvFocus(
                    'group/rail relative flex h-[48px] items-center gap-3 rounded-[15px] px-3 text-[14px] font-medium tracking-[-0.01em] focus:scale-[1.025]',
                  ),
                  active
                    ? 'border border-volt/25 bg-[linear-gradient(100deg,rgba(215,183,122,0.16),rgba(201,75,85,0.08))] text-ivory shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                    : 'border border-transparent text-ivory/52 hover:border-white/[0.05] hover:bg-white/[0.035] hover:text-ivory/85',
                )}
              >
                <span
                  className={cn(
                    'grid h-7 w-7 shrink-0 place-items-center rounded-[10px] transition-colors',
                    active
                      ? 'bg-volt/[0.16] text-volt'
                      : 'bg-white/[0.035] text-ivory/55 group-hover/rail:bg-white/[0.06] group-hover/rail:text-ivory/85',
                  )}
                >
                  <Icon
                    className="h-[15px] w-[15px] transition-transform duration-300 ease-out-expo group-hover/rail:scale-110"
                    strokeWidth={1.9}
                  />
                </span>
                <span className="flex-1">{item.label}</span>
                {active ? <span className="h-4 w-[3px] rounded-full bg-volt shadow-[0_0_10px_rgba(215,183,122,0.65)]" /> : null}
              </Link>
            );
          })}
        </div>

        <div className="relative z-10 mt-auto hidden min-[1200px]:block">
          <div className="rounded-[18px] border border-white/[0.08] bg-white/[0.025] p-3.5">
            <div className="mb-2.5 flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-volt" />
              <span className="font-display text-[9px] font-semibold uppercase tracking-[0.15em] text-volt/85">Your private cinema</span>
            </div>
            <p className="font-display text-[12.5px] leading-snug text-ivory/70">
              Your room. Your list.
              <br />
              No account required.
            </p>
          </div>
        </div>
      </nav>

      {/* ---------- The screen ---------- */}
      <main data-tv-main className="tv-page relative flex-1 overflow-y-auto overflow-x-hidden">{children}</main>
    </div>
  );
}
