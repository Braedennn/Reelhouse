'use client';

// The TV search room: an editorial prompt above one large command field,
// compact kind filters, and a poster wall of results. The field remains the
// first focus target so the television keyboard opens immediately.

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Search as SearchIcon } from 'lucide-react';
import { fetchSearch } from '@/lib/api';
import { TvCard } from '@/components/tv/TvCard';
import { tvFocus } from '@/components/tv/TvShell';
import { useTvRoute } from '@/lib/tv-route';
import { cn } from '@/lib/utils';
import type { MediaKind } from '@/lib/types';

export function TvSearchPage() {
  const route = useTvRoute();
  const router = useRouter();
  const query = route.query ?? '';
  const [draft, setDraft] = React.useState(query);

  React.useEffect(() => {
    setDraft(query);
  }, [query]);

  const inputRef = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const raiseKeyboard = React.useCallback(async () => {
    try {
      const { Keyboard } = await import('@capacitor/keyboard');
      await Keyboard.show();
    } catch {
      // The plugin is a convenience, not a requirement.
    }
  }, []);

  const searchParams = useSearchParams();
  const kind = (searchParams?.get('kind') as MediaKind | 'all' | null) ?? 'all';
  const { data, isLoading } = useQuery({
    queryKey: ['tv-search', query, kind],
    queryFn: () => fetchSearch(query, kind),
    enabled: query.length > 0,
  });
  const results = data ?? [];

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (draft.trim()) router.push(`/tv/search?q=${encodeURIComponent(draft.trim())}`);
  };

  const kindLabel = kind === 'movie' ? 'films' : kind === 'tv' ? 'shows' : 'titles';

  return (
    <div className="relative min-h-full overflow-clip px-8 pb-10 pt-7 xl:px-12 xl:pb-16 xl:pt-10">
      <div className="tv-grid pointer-events-none absolute inset-0 opacity-70" />

      <section className="relative overflow-clip rounded-[24px] border border-white/[0.08] bg-[#171014] px-5 pb-5 pt-6 xl:rounded-[30px] xl:px-9 xl:pb-8 xl:pt-10">
        <div className="pointer-events-none absolute -right-24 -top-32 h-[360px] w-[360px] rounded-full bg-signal/[0.14] blur-[90px]" />
        <div className="pointer-events-none absolute -bottom-32 left-1/4 h-[300px] w-[300px] rounded-full bg-volt/[0.08] blur-[100px]" />

        <div className="relative z-10">
          <p className="tv-kicker flex items-center gap-2 text-volt">
            <span className="h-1 w-1 rounded-full bg-volt" />
            Search the house
          </p>
          <h1 className="tv-editorial mt-2 max-w-3xl text-[36px] leading-[0.95] text-ivory xl:mt-3 xl:text-[56px]">
            Find something <span className="italic text-volt/90">unforgettable.</span>
          </h1>
          <p className="mt-2.5 hidden max-w-xl text-[12.5px] leading-relaxed text-ivory/48 sm:block xl:mt-4 xl:text-[14px]">
            Search the film and television catalog, then let the projector take over.
          </p>

          <form onSubmit={submit} className="mt-4 flex items-center gap-2.5 xl:mt-7 xl:gap-3">
            <div className="group/field flex h-[52px] min-w-0 flex-1 items-center gap-3 rounded-[16px] border border-white/10 bg-night-950/70 px-3.5 transition-all duration-300 focus-within:border-volt/60 focus-within:shadow-[0_0_0_3px_rgba(215,183,122,0.07),0_16px_40px_-22px_rgba(0,0,0,0.95)] xl:h-[62px] xl:gap-4 xl:rounded-[20px] xl:px-5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[11px] bg-volt text-night-950 xl:h-9 xl:w-9 xl:rounded-[12px]">
                <SearchIcon className="h-4 w-4 xl:h-[17px] xl:w-[17px]" strokeWidth={2.1} />
              </span>
              <input
                ref={inputRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (draft.trim()) router.push(`/tv/search?q=${encodeURIComponent(draft.trim())}`);
                  }
                }}
                data-tv-focus
                data-tv-autofocus
                data-focus-key="search-input"
                onFocus={() => void raiseKeyboard()}
                placeholder="Search films and shows"
                aria-label="Search films and shows"
                className="h-full w-full bg-transparent font-display text-[14px] font-medium text-ivory placeholder:text-ivory/28 focus:outline-none xl:text-[17px]"
              />
              {draft.trim() ? (
                <button
                  type="submit"
                  data-tv-focus
                  data-focus-key="search-submit"
                  className={tvFocus(
                    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-volt px-3.5 font-display text-[11.5px] font-semibold text-night-950 hover:bg-volt-300 xl:h-10 xl:px-4 xl:text-[13px]',
                  )}
                >
                  Search
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <span className="hidden shrink-0 rounded-md border border-white/10 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-ivory/28 sm:block xl:text-[9px]">
                  Enter
                </span>
              )}
            </div>

            <div className="flex h-[52px] shrink-0 items-center gap-0.5 rounded-[16px] border border-white/[0.08] bg-night-900/75 p-1 xl:h-[62px] xl:gap-1 xl:rounded-[20px] xl:p-1.5">
              {(['all', 'movie', 'tv'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  data-tv-focus
                  data-focus-key={`search-kind-${option}`}
                  onClick={() => router.push(`/tv/search?q=${encodeURIComponent(query)}&kind=${option}`)}
                  className={cn(
                    tvFocus('h-full rounded-[12px] px-3 font-display text-[10.5px] font-semibold xl:rounded-[14px] xl:px-5 xl:text-[13px]'),
                    kind === option
                      ? 'bg-[#2C1F26] text-volt shadow-[inset_0_0_0_1px_rgba(215,183,122,0.22)]'
                      : 'text-ivory/42 hover:bg-white/[0.04] hover:text-ivory',
                  )}
                >
                  {option === 'all' ? 'All' : option === 'movie' ? 'Films' : 'Shows'}
                </button>
              ))}
            </div>
          </form>
        </div>
      </section>

      <section className="relative mt-6 xl:mt-9">
        {!query ? (
          <div className="grid min-h-[28vh] place-items-center rounded-[22px] border border-white/[0.07] bg-night-900/30 px-6 py-7 text-center xl:min-h-[36vh] xl:rounded-[28px] xl:px-8 xl:py-12">
            <div className="max-w-md">
              <span className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-[14px] border border-white/10 bg-white/[0.03] xl:mb-5 xl:h-14 xl:w-14 xl:rounded-[18px]">
                <SearchIcon className="h-4 w-4 text-volt xl:h-6 xl:w-6" strokeWidth={1.6} />
              </span>
              <p className="tv-editorial text-[26px] leading-tight text-ivory/85 xl:text-[32px]">
                The screen is yours.
              </p>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-ivory/40 xl:mt-2 xl:text-[14px]">
                Start typing a film or series title. Try a favourite director, a franchise, or tonight&apos;s mood.
              </p>
            </div>
          </div>
        ) : isLoading ? (
          <div>
            <div className="mb-4 flex items-center gap-2.5 xl:mb-6 xl:gap-3">
              <span className="block h-1 w-1 animate-pulse rounded-full bg-volt" />
              <p className="tv-kicker text-ivory/40">Pulling the matching prints</p>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-x-4 gap-y-6 xl:grid-cols-[repeat(auto-fill,minmax(188px,1fr))] xl:gap-x-5 xl:gap-y-8">
              {Array.from({ length: 10 }).map((_, index) => (
                <div key={index} className="skeleton aspect-[2/3] w-full rounded-[18px] border border-white/[0.06] bg-night-850" />
              ))}
            </div>
          </div>
        ) : results.length === 0 ? (
          <div className="grid min-h-[28vh] place-items-center rounded-[22px] border border-white/[0.07] bg-night-900/30 px-6 py-7 text-center xl:min-h-[36vh] xl:rounded-[28px] xl:px-8 xl:py-12">
            <div className="max-w-lg">
              <p className="tv-kicker text-signal">No prints matched</p>
              <p className="tv-editorial mt-2 text-[30px] leading-none text-ivory xl:mt-3 xl:text-[40px]">
                Nothing for &ldquo;{query}&rdquo;.
              </p>
              <p className="mt-2 text-[12px] text-ivory/45 xl:mt-3 xl:text-[14px]">
                Check the spelling, try a shorter title, or switch the filter above.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3 xl:mb-6 xl:gap-4">
              <div>
                <p className="tv-kicker mb-1 text-volt xl:mb-1.5">Search results</p>
                <h2 className="font-display text-[21px] font-semibold leading-none tracking-[-0.03em] text-ivory xl:text-[28px]">
                  &ldquo;{query}&rdquo;
                </h2>
              </div>
              <span className="rounded-full border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 font-display text-[8px] font-medium uppercase tracking-[0.1em] text-ivory/42 xl:px-3.5 xl:py-2 xl:text-[10px] xl:tracking-[0.14em]">
                {results.length} {kindLabel} found
              </span>
            </div>

            <div className="grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-x-4 gap-y-6 [&>a]:w-full xl:grid-cols-[repeat(auto-fill,minmax(188px,1fr))] xl:gap-x-5 xl:gap-y-8">
              {results.map((media, index) => (
                <TvCard key={`${media.kind}-${media.id}`} media={media} priority={index < 8} />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
