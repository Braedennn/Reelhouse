// The HLS manifest proxy.
//
// The resolver stores the upstream playlist URL; the renderer only ever sees
// a same-origin proxy URL built from the source id. This route is what turns
// that id back into a playlist the player can use.
//
// Two shapes of playlist come through here:
//
//   a master playlist  lists variants — each one is rewritten to point back
//                      at this route, so the player can pick a quality
//   a media playlist   lists segments — each one is rewritten to point at the
//                      segment route
//
// The upstream URL never reaches the renderer, and a caller cannot smuggle
// an arbitrary URL through `u=`: it has to belong to the stored source's
// origin or to an origin the resolver already approved.
//
// GET /api/hls/manifest?s=<source_id>[&u=<relative variant url>]

import { upstreamText } from '@/lib/server/upstream';
import { rejectNonLoopback } from '@/lib/server/loopback';
import { approveOrigin, isApprovedOrigin, isSafePublicUrl } from '@/lib/server/origins';
import { restampToken, upstreamFor } from '@/lib/server/resolver';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 10_000;
const ID = /^[a-zA-Z0-9._-]{1,80}$/;

function sameOrigin(recordUrl: string, candidate: URL): boolean {
  try {
    return new URL(recordUrl).origin === candidate.origin;
  } catch {
    return false;
  }
}

/** May the player ask for this URL? */
function allowed(recordUrl: string, candidate: URL): boolean {
  if (!isSafePublicUrl(candidate.toString())) return false;
  if (sameOrigin(recordUrl, candidate)) return true;
  if (isApprovedOrigin(candidate.toString())) return true;
  return false;
}

export async function GET(request: Request) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('s') ?? '';
  const rawVariant = searchParams.get('u');

  if (!ID.test(id)) {
    return Response.json({ error: 'unsupported source reference' }, { status: 400 });
  }

  const record = upstreamFor(id);
  if (!record) {
    return Response.json({ error: 'source is no longer available' }, { status: 404 });
  }
  if (record.kind !== 'hls') {
    return Response.json({ error: 'source is not an HLS stream' }, { status: 400 });
  }

  let upstream: URL;
  try {
    const requested = rawVariant ? new URL(rawVariant, record.url).toString() : record.url;
    // A child playlist's URL carries the token the master minted for it,
    // which is stale by the time it is asked for. Re-stamp it with the
    // source's live viewer token.
    upstream = new URL(restampToken(requested, record.url));
  } catch {
    return Response.json({ error: 'unsupported manifest url' }, { status: 400 });
  }

  if (!allowed(record.url, upstream)) {
    return Response.json({ error: 'unsupported manifest url' }, { status: 400 });
  }

  const headers: Record<string, string> = {
    accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/*,*/*',
    ...record.headers,
  };
  if (record.referer) headers.referer = record.referer;

  let body: string;
  let manifestBase = upstream.toString();
  try {
    const response = await upstreamText(upstream.toString(), {
      headers,
      timeoutMs: TIMEOUT_MS,
      retries: 1,
    });
    if (response.status < 200 || response.status >= 300) {
      return Response.json({ error: `upstream responded ${response.status}` }, { status: 502 });
    }
    body = response.body;
    manifestBase = response.url ?? manifestBase;
  } catch {
    return Response.json({ error: 'upstream manifest unreachable' }, { status: 504 });
  }

  // A master playlist names its variants; anything else is a media playlist.
  const isMaster = /#EXT-X-STREAM-INF/i.test(body);

  const rewriteUri = (raw: string, kind: 'manifest' | 'segment'): string => {
    let absoluteUrl: URL;
    try {
      absoluteUrl = new URL(raw, manifestBase);
    } catch {
      return raw;
    }
    // A variant that lives on another host was named by the provider's own
    // playlist, so that host is legitimate — it is remembered for the
    // segment route.
    approveOrigin(absoluteUrl.toString());
    const target =
      kind === 'manifest'
        ? `/api/hls/manifest?s=${encodeURIComponent(id)}&u=${encodeURIComponent(absoluteUrl.toString())}`
        : `/api/hls/segment?s=${encodeURIComponent(id)}&u=${encodeURIComponent(absoluteUrl.toString())}`;
    return target;
  };

  const lines = body.split(/\r?\n/);
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      // A URI attribute belongs to whatever the playlist carries: a variant
      // in a master playlist, a segment or a subtitle in a media playlist.
      const rewritten = line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
        const kind: 'manifest' | 'segment' = isMaster
          ? 'manifest'
          : 'segment';
        return `URI="${rewriteUri(uri, kind)}"`;
      });
      out.push(rewritten);
      continue;
    }

    // A bare line is a URI. In a master playlist it is the variant playlist;
    // in a media playlist it is a segment.
    out.push(rewriteUri(trimmed, isMaster ? 'manifest' : 'segment'));
  }

  return new Response(out.join('\n'), {
    status: 200,
    headers: {
      'content-type': 'application/vnd.apple.mpegurl',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}
