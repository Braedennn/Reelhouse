// The subtitle proxy.
//
// Subtitles come from two places: the provider (a list of files next to the
// episode) and the HLS playlist itself (an `EXT-X-MEDIA` entry). Both end up
// here, are fetched with the Referer their host demands, and are handed back
// as WebVTT so the browser can attach them.
//
// GET /api/subtitles?s=<source_id>&i=<index>
// GET /api/subtitles?s=<source_id>&u=<absolute playlist subtitle url>

import { upstreamFor } from '@/lib/server/resolver';
import { rejectNonLoopback } from '@/lib/server/loopback';
import { fetchSubtitle } from '@/lib/server/subtitles';
import { isApprovedOrigin, isSafePublicUrl } from '@/lib/server/origins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID = /^[a-zA-Z0-9._-]{1,80}$/;

function allowed(recordUrl: string, candidate: URL): boolean {
  if (!isSafePublicUrl(candidate.toString())) return false;
  try {
    if (new URL(recordUrl).origin === candidate.origin) return true;
  } catch {
    return false;
  }
  return isApprovedOrigin(candidate.toString());
}

export async function GET(request: Request) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('s') ?? '';
  const rawUrl = searchParams.get('u');
  const index = Number(searchParams.get('i') ?? '0');

  if (!ID.test(id)) {
    return Response.json({ error: 'unsupported source reference' }, { status: 400 });
  }

  const record = upstreamFor(id);
  if (!record) {
    return Response.json({ error: 'source is no longer available' }, { status: 404 });
  }

  let target: string | null = null;

  if (rawUrl) {
    let candidate: URL;
    try {
      candidate = new URL(rawUrl, record.url);
    } catch {
      return Response.json({ error: 'unsupported subtitle url' }, { status: 400 });
    }
    if (!allowed(record.url, candidate)) {
      return Response.json({ error: 'unsupported subtitle url' }, { status: 400 });
    }
    target = candidate.toString();
  } else {
    const track = record.subtitles[index];
    if (!track) {
      return Response.json({ error: 'no such subtitle track' }, { status: 404 });
    }
    target = track.url;
  }

  const result = await fetchSubtitle(target, record.referer, record.headers);
  if (result.status < 200 || result.status >= 300) {
    return Response.json(
      { error: 'subtitle unavailable' },
      { status: result.status === 404 ? 404 : 502 },
    );
  }

  return new Response(result.body, {
    status: 200,
    headers: {
      'content-type': 'text/vtt; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}
