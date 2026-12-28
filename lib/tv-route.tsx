'use client';

// Where a TV screen gets its parameters.
//
// The desktop and Windows apps route with Next's file system, and these
// values fall through to useParams/useSearchParams. The Android APK is a
// single page: it parses the location itself and provides the values
// instead, so the same screens render under both frameworks unchanged.

import * as React from 'react';
import { useParams, useSearchParams } from 'next/navigation';

interface TvRouteValue {
  kind?: string;
  id?: string;
  season?: number;
  episode?: number;
  restart?: boolean;
  query?: string;
}

const TvRouteContext = React.createContext<TvRouteValue | null>(null);

/** Provides the route values (the Android boot's role). */
export function TvRouteProvider({
  value,
  children,
}: {
  value: TvRouteValue;
  children: React.ReactNode;
}) {
  return <TvRouteContext.Provider value={value}>{children}</TvRouteContext.Provider>;
}

/** The current screen's parameters, whichever framework provided them. */
export function useTvRoute(): TvRouteValue {
  const provided = React.useContext(TvRouteContext);
  const params = useParams<{ kind?: string; id?: string }>() ?? {};
  const search = useSearchParams();

  if (provided) {
    return {
      ...provided,
      query: provided.query ?? (search?.get('q') ?? undefined),
    };
  }

  return {
    kind: params.kind,
    id: params.id,
    season: search?.get('s') ? Number(search.get('s')) : undefined,
    episode: search?.get('e') ? Number(search.get('e')) : undefined,
    restart: search?.get('restart') === '1',
    query: search?.get('q') ?? undefined,
  };
}