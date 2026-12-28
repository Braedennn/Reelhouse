// The source resolver route.
//
// Asks every configured provider for this episode, probes what comes back,
// and answers with a health-scored pool of playable servers.
//
// GET /api/sources
//   ?kind=movie|tv
//   &id=<imdb id, e.g. tt1375666>
//   &s=<season>       (series only)
//   &e=<episode>      (series only)
//   &title=<name>
//   &year=<year>
//   &episodeTitle=<name>
//   &preferred=<provider id>
//   &fresh=1          — skip the cache

import { resolveEpisode } from '@/lib/server/resolver';
import { rejectNonLoopback } from '@/lib/server/loopback';
import { isCatalogId } from '@/lib/utils';
import type { MediaKind } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  const { searchParams } = new URL(request.url);

  const rawKind = searchParams.get('kind') ?? 'movie';
  const kind: MediaKind = rawKind === 'tv' ? 'tv' : 'movie';

  const id = (searchParams.get('id') ?? '').trim();
  if (!isCatalogId(id)) {
    return Response.json({ error: 'a valid title id is required' }, { status: 400 });
  }

  const title = (searchParams.get('title') ?? '').trim();
  if (!title) {
    return Response.json({ error: 'title is required' }, { status: 400 });
  }

  const season = searchParams.get('s');
  const episode = searchParams.get('e');
  const year = searchParams.get('year');
  const runtime = searchParams.get('runtime');

  const result = await resolveEpisode(
    {
      kind,
      id,
      title,
      year: year ? Number(year) : undefined,
      season: season ? Number(season) : undefined,
      episode: episode ? Number(episode) : undefined,
      episodeTitle: searchParams.get('episodeTitle') ?? undefined,
      runtimeMinutes: runtime ? Number(runtime) : undefined,
    },
    {
      preferredProvider: searchParams.get('preferred') ?? undefined,
      fresh: searchParams.get('fresh') === '1',
    },
  );

  return Response.json(result, { headers: { 'cache-control': 'no-store' } });
}
