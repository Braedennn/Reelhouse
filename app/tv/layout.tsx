// The TV app: one route family under /tv, its own shell, its own rules.
// It sits outside the desktop's `(app)` group, so the Header and the main
// wrapper never render on these routes at all — the rail is the navigation.

import { TvShell } from '@/components/tv/TvShell';

export default function TvLayout({ children }: { children: React.ReactNode }) {
  return <TvShell>{children}</TvShell>;
}