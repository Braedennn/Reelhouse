'use client';

// The Android build hands the shell its current single-page path through this
// tiny context. Keeping it separate from the route params lets the shell stay
// outside the page tree while following pushState navigation immediately.

import * as React from 'react';

const TvPathContext = React.createContext<string | null>(null);

export function TvPathProvider({
  value,
  children,
}: {
  readonly value: string;
  readonly children: React.ReactNode;
}) {
  return <TvPathContext.Provider value={value}>{children}</TvPathContext.Provider>;
}

export function useTvPath(): string | null {
  return React.useContext(TvPathContext);
}
