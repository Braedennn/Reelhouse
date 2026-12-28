// The catalog route — everything the home page needs, in one round trip.
//
// The renderer never talks to Cinemeta directly; the server owns the
// upstream calls. One request that fans out server-side is also one request
// from the browser, and the rows arrive together instead of in a stagger.
//
// Cinemeta needs no API key, so this works with zero configuration.

import { home } from '@/lib/server/catalog';
import { rejectNonLoopback } from '@/lib/server/loopback';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  try {
    const catalog = await home();
    return Response.json(catalog, {
      headers: { 'cache-control': 'public, max-age=60' },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'catalog unavailable' },
      { status: 502 },
    );
  }
}
