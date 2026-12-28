'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { fetchCatalog } from '@/lib/api';
import { Hero } from '@/components/media/Hero';
import { MediaRow, MediaRowSkeleton } from '@/components/media/MediaRow';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export default function HomePage() {
  const { data, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ['catalog'],
    queryFn: fetchCatalog,
  });

  if (error) {
    const message = error instanceof Error ? error.message : 'The catalog is unavailable.';
    return (
      <div className="grid min-h-[70vh] place-items-center px-6">
        <div className="max-w-md space-y-4 rounded-xl border border-edge bg-void-850 p-8 text-center shadow-card">
          <AlertTriangle className="mx-auto h-8 w-8 text-gold" />
          <h1 className="text-lg font-semibold text-ink-50">The catalog is unreachable</h1>
          <p className="selectable text-sm leading-relaxed text-ink-300">{message}</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            <RefreshCw className={cn('h-3.5 w-3.5', isRefetching && 'animate-spin')} />
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-20">
      {isLoading || !data ? (
        <>
          <div className="skeleton h-[62vh] min-h-[420px] w-full rounded-none" />
          <div className="mt-10 space-y-10">
            <MediaRowSkeleton />
            <MediaRowSkeleton />
          </div>
        </>
      ) : (
        <>
          <Hero items={data.hero} />

          <div className="mt-10 space-y-10">
            <MediaRow title="Trending this week" items={data.trending} priority />
            <MediaRow title="Popular films" items={data.popularMovies} />
            <MediaRow title="Popular series" items={data.popularShows} />
            <MediaRow title="Top rated films" items={data.topRatedMovies} />
            <MediaRow title="Top rated series" items={data.topRatedShows} />
            <MediaRow title="Recently released" items={data.newMovies ?? []} />
            <MediaRow title="New episodes" items={data.newShows ?? []} />
            <MediaRow title="Public domain cinema" items={data.publicDomain ?? []} />
            <MediaRow title="Classic TV, complete series" items={data.classicTv ?? []} />
          </div>
        </>
      )}
    </div>
  );
}
