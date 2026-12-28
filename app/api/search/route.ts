// Search.
//
// GET /api/search?q=<query>&kind=all|movie|tv

import { search } from '@/lib/server/catalog';
import { rejectNonLoopback } from '@/lib/server/loopback';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  const { searchParams } = new URL(request.url);
  const query = (searchParams.get('q') ?? '').trim();
  const rawKind = searchParams.get('kind') ?? 'all';

  if (!query) {
    return Response.json({ results: [] });
  }
  if (query.length > 120) {
    return Response.json({ error: 'query is too long' }, { status: 400 });
  }

  const kind = rawKind === 'movie' || rawKind === 'tv' ? rawKind : 'all';

  try {
    const results = await search(query, kind);
    return Response.json({ results }, { headers: { 'cache-control': 'public, max-age=30' } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'search unavailable' },
      { status: 502 },
    );
  }
}
