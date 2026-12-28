'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { fetchCatalog } from '@/lib/api';
import { PosterCard, PosterCardSkeleton } from '@/components/media/PosterCard';
import { cn, formatRating, formatYear } from '@/lib/utils';
import type { MediaKind } from '@/lib/types';

const GENRE_LABELS: Record<string, string> = {};

export default function BrowsePage() {
  const params = useParams<{ kind: string }>();
  const kind: MediaKind = params.kind === 'tv' ? 'tv' : 'movie';

  const { data, isLoading } = useQuery({ queryKey: ['catalog'], queryFn: fetchCatalog });

  const items = React.useMemo(() => {
    if (!data) return [];
    return kind === 'tv'
      ? [...(data.popularShows ?? []), ...(data.topRatedShows ?? [])]
      : [...(data.popularMovies ?? []), ...(data.topRatedMovies ?? [])];
  }, [data, kind]);

  // One row per title, deduplicated by id.
  const unique = React.useMemo(() => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = `${item.kind}-${item.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [items]);

  return (
    <div className="px-5 py-8">
      <h1 className="text-lg font-semibold text-ink-50">{kind === 'tv' ? 'Series' : 'Films'}</h1>
      <p className="mt-1 text-sm text-ink-500">
        {isLoading ? 'Loading the shelf…' : `${unique.length} titles`}
      </p>

      <div className="mt-6 flex flex-wrap gap-3.5">
        {isLoading
          ? Array.from({ length: 18 }).map((_, index) => <PosterCardSkeleton key={index} />)
          : unique.map((media, index) => (
              <PosterCard key={`${media.kind}-${media.id}`} media={media} priority={index < 8} />
            ))}
      </div>
    </div>
  );
}
