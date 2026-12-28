// App status — what the Settings page shows.
//
// Answers two questions: is the catalog reachable, and which providers are
// loaded (plus whether any provider file failed to parse).
//
// GET /api/status

import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { providerErrors, providerLocations } from '@/lib/server/providers/registry';
import { rejectNonLoopback } from '@/lib/server/loopback';
import { providerInventory } from '@/lib/server/resolver';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function manifestVersion(path: string) {
  try {
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' && manifest.version.trim() ? manifest.version : null;
  } catch {
    return null;
  }
}

function appVersion() {
  const injected = process.env.REELHOUSE_BUILD_VERSION?.trim();
  if (injected) return injected;

  // The standalone server's working directory is resources/app/.next-standalone/
  // standalone in a packaged build. Its parent manifest carries Electron's app
  // version (including REELHOUSE_BUILD_VERSION), unlike npm's development env.
  const cwd = process.cwd();
  const isStandalone = basename(cwd) === 'standalone' && basename(dirname(cwd)) === '.next-standalone';
  const candidates = isStandalone
    ? [join(cwd, '..', '..', 'package.json'), join(cwd, 'package.json')]
    : [join(cwd, 'package.json')];
  for (const candidate of candidates) {
    const version = manifestVersion(candidate);
    if (version) return version;
  }

  return process.env.npm_package_version || 'unknown';
}

export async function GET(request: Request) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  return Response.json(
    {
      catalog: {
        // Cinemeta needs no key: the catalog is either reachable or it is not.
        configured: true,
        provider: 'Cinemeta (Stremio)',
        note: 'No API key required',
      },
      providers: providerInventory(),
      providerErrors: providerErrors(),
      providerLocations: providerLocations(),
      version: appVersion(),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
