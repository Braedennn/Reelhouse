'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Search, X, Minus, Square, X as CloseIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isElectron, windowBridge } from '@/lib/electron';

const NAV = [
  { href: '/', label: 'Home' },
  { href: '/browse/movie', label: 'Movies' },
  { href: '/browse/tv', label: 'Shows' },
  { href: '/library', label: 'My List' },
] as const;

/**
 * The desktop app's navigation.
 *
 * This belongs to the desktop routes only (the `(app)` group); the television
 * interface has its own shell with a rail and renders no such bar — it is not
 * hidden from any surface by CSS, it is simply never part of one.
 */
export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const [query, setQuery] = React.useState('');
  const [focused, setFocused] = React.useState(false);
  const [maximized, setMaximized] = React.useState(false);
  const [electron, setElectron] = React.useState(false);

  React.useEffect(() => {
    setElectron(isElectron());
    const bridge = windowBridge();
    if (!bridge) return;
    return bridge.onState((state) => setMaximized(state.maximized));
  }, []);

  const submit = React.useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      const trimmed = query.trim();
      if (!trimmed) return;
      router.push(`/search?q=${encodeURIComponent(trimmed)}`);
      setFocused(false);
    },
    [query, router],
  );

  return (
    <header className="app-drag sticky top-0 z-40 flex h-14 items-center gap-6 border-b border-edge bg-void px-5">
      <Link href="/" className="group flex shrink-0 items-baseline gap-2">
        <span className="text-[15px] font-bold tracking-[0.22em] text-ink-50">
          REEL<span className="text-gold">HOUSE</span>
        </span>
        <span className="marquee-rule h-px w-0 transition-all duration-500 ease-out-expo group-hover:w-8" />
      </Link>

      <nav className="flex items-center gap-1">
        {NAV.map((item) => {
          const active =
            item.href === '/'
              ? pathname === '/'
              : (pathname?.startsWith(item.href) ?? false);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'relative rounded-md px-3 py-1.5 text-[13px] transition-colors duration-200',
                active ? 'text-ink-50' : 'text-ink-400 hover:text-ink-100',
              )}
            >
              {item.label}
              <span
                className={cn(
                  'absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-gold transition-transform duration-300 ease-out-expo',
                  active ? 'scale-x-100' : 'scale-x-0',
                )}
              />
            </Link>
          );
        })}
      </nav>

      <form onSubmit={submit} className="ml-auto flex items-center">
        <div
          className={cn(
            'flex items-center gap-2 rounded-lg border bg-void-850 px-3 transition-all duration-300 ease-out-expo',
            focused ? 'w-72 border-edge-hi' : 'w-52 border-edge',
          )}
        >
          <Search className={cn('h-3.5 w-3.5 shrink-0', focused ? 'text-gold' : 'text-ink-500')} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Search films and shows"
            className="h-9 w-full bg-transparent text-[13px] text-ink-100 placeholder:text-ink-500 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="grid h-5 w-5 shrink-0 place-items-center rounded text-ink-500 transition hover:text-ink-100"
              aria-label="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      </form>

      {electron ? <WindowButtons maximized={maximized} /> : null}
    </header>
  );
}

function WindowButtons({ maximized }: { maximized: boolean }) {
  const bridge = windowBridge();
  return (
    <div className="ml-4 flex items-center gap-1">
      <button
        type="button"
        onClick={() => bridge?.minimize()}
        className="grid h-8 w-8 place-items-center rounded-md text-ink-400 transition hover:bg-void-700 hover:text-ink-100"
        aria-label="Minimize"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => bridge?.toggleMaximize()}
        className="grid h-8 w-8 place-items-center rounded-md text-ink-400 transition hover:bg-void-700 hover:text-ink-100"
        aria-label={maximized ? 'Restore' : 'Maximize'}
      >
        <Square className={cn('h-3 w-3', maximized && 'scale-90')} />
      </button>
      <button
        type="button"
        onClick={() => bridge?.close()}
        className="grid h-8 w-8 place-items-center rounded-md text-ink-400 transition hover:bg-flare hover:text-void"
        aria-label="Close"
      >
        <CloseIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
