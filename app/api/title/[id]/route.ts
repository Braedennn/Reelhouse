// Title details — one title, everything about it.
//
// GET /api/title/[id]?kind=movie|tv
//
// The id is an IMDb id ("tt1375666").

import { titleDetails } from '@/lib/server/catalog';
import { rejectNonLoopback } from '@/lib/server/loopback';
import { isCatalogId } from '@/lib/utils';
import type { MediaKind } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  const { id } = await context.params;

  if (!isCatalogId(id)) {
    return Response.json({ error: 'invalid title id' }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  const rawKind = searchParams.get('kind') ?? 'movie';
  const kind: MediaKind = rawKind === 'tv' ? 'tv' : 'movie';

  try {
    const details = await titleDetails(id, kind);
    return Response.json({ details }, { headers: { 'cache-control': 'public, max-age=120' } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : 'title unavailable' },
      { status: 502 },
    );
  }
}
