// The route transition.
//
// A template re-mounts on every navigation, which is exactly what a page
// transition wants: each route enters on its own, once, instead of a shell
// that animates once and never again.
//
// The motion is deliberately small — a 12px rise and a fade. A streaming app
// is navigated dozens of times a session; anything wider reads as lag.

'use client';

import * as React from 'react';

export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <div className="animate-fade-up opacity-0" style={{ animationFillMode: 'forwards', animationDuration: '0.42s' }}>
      {children}
    </div>
  );
}