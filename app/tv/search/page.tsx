'use client';

// The TV search route. The screen itself lives in
// components/tv/pages/Search, shared by the desktop's file routes and the
// Android APK's single page.

import * as React from 'react';
import { TvSearchPage } from '@/components/tv/pages/Search';

export default function TvSearchRoute() {
  // useSearchParams needs a boundary under a static prerender.
  return (
    <React.Suspense fallback={<div className="grid min-h-[50vh] place-items-center" />}>
      <TvSearchPage />
    </React.Suspense>
  );
}