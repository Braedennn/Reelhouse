'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { fetchSearch } from '@/lib/api';
import { PosterCard, PosterCardSkeleton } from '@/components/media/PosterCard';
import { cn, formatRating, formatYear } from '@/lib/utils';
import type { MediaKind, MediaSummary } from '@/lib/types';

export default function SearchPage() {
  return (
    <React.Suspense
      fallback={
        <div className="grid min-h-[60vh] place-items-center">
          <p className="eyebrow">Searching</p>
        </div>
      }
    >
      <SearchInner />
    </React.Suspense>
  );
}

function SearchInner() {
  const params = useSearchParams();
  const router = useRouter();
  const query = params.get('q') ?? '';
  const kind = (params.get('kind') as MediaKind | 'all' | null) ?? 'all';

  const { data, isLoading } = useQuery({
    queryKey: ['search', query, kind],
    queryFn: () => fetchSearch(query, kind),
    enabled: query.length > 0,
  });

  const setKind = (next: MediaKind | 'all') => {
    router.push(`/search?q=${encodeURIComponent(query)}&kind=${next}`);
  };

  if (!query) {
    return (
      <div className="grid min-h-[60vh] place-items-center px-6 text-center">
        <p className="text-sm text-ink-400">Search for a film or a series.</p>
      </div>
    );
  }

  const results = data ?? [];

  return (
    <div className="px-5 py-8">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-ink-50">
          <span className="h-4 w-0.5 rounded-full bg-gold shadow-[0_0_10px_rgba(245,181,68,0.6)]" />
          {isLoading ? 'Searching…' : `${results.length} result${results.length === 1 ? '' : 's'}`}
        </h1>
        <span className="text-sm text-ink-500">for “{query}”</span>

        <div className="ml-auto flex items-center gap-1 rounded-lg border border-edge bg-void-850 p-1">
          {(['all', 'movie', 'tv'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setKind(option)}
              className={cn(
                'press rounded-md px-3 py-1.5 text-[12px] font-medium transition-all duration-300 ease-out-expo',
                kind === option
                  ? 'bg-gold/12 text-gold shadow-[inset_0_-2px_0_0_#F5B544]'
                  : 'text-ink-400 hover:text-ink-100',
              )}
            >
              {option === 'all' ? 'All' : option === 'movie' ? 'Films' : 'Series'}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex flex-wrap gap-3.5">
          {Array.from({ length: 12 }).map((_, index) => (
            <PosterCardSkeleton key={index} />
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="grid min-h-[40vh] place-items-center text-center">
          <p className="text-sm text-ink-400">Nothing matched that.</p>
          <p className="mt-1 text-[12px] text-ink-500">
            Try a different title, or check the spelling.
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3.5 animate-fade-up" style={{ animationFillMode: 'forwards' }}>
          {results.map((media, index) => (
            <PosterCard key={`${media.kind}-${media.id}`} media={media} priority={index < 8} />
          ))}
        </div>
      )}
    </div>
  );
}
