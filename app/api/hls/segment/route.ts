// The HLS segment proxy.
//
// One segment, relayed from the CDN to the renderer with the Referer the CDN
// demands. The bytes are streamed through rather than buffered — a segment
// can be several megabytes, and holding one in memory would undo the point
// of the proxy.
//
// GET /api/hls/segment?s=<source_id>&u=<absolute segment url>

import { Readable } from 'node:stream';
import { upstreamStream } from '@/lib/server/upstream';
import { rejectNonLoopback } from '@/lib/server/loopback';
import { isApprovedOrigin, isSafePublicUrl } from '@/lib/server/origins';
import { restampToken, upstreamFor } from '@/lib/server/resolver';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 20_000;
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
  const raw = searchParams.get('u') ?? '';

  if (!ID.test(id)) {
    return Response.json({ error: 'unsupported source reference' }, { status: 400 });
  }

  const record = upstreamFor(id);
  if (!record) {
    return Response.json({ error: 'source is no longer available' }, { status: 404 });
  }

  let upstream: URL;
  try {
    upstream = new URL(raw, record.url);
  } catch {
    return Response.json({ error: 'unsupported segment url' }, { status: 400 });
  }

  if (!allowed(record.url, upstream)) {
    return Response.json({ error: 'unsupported segment url' }, { status: 400 });
  }

  // Segment lines inherit the playlist's baked token, which is stale by the
  // time it is asked for; the source's live viewer token replaces it.
  upstream = new URL(restampToken(upstream.toString(), record.url));

  const headers: Record<string, string> = { ...record.headers };
  if (record.referer) headers.referer = record.referer;
  const range = request.headers.get('range');
  if (range) headers.range = range;

  let response: Awaited<ReturnType<typeof upstreamStream>>;
  try {
    response = await upstreamStream(upstream.toString(), {
      headers,
      timeoutMs: TIMEOUT_MS,
      retries: 1,
      // If the player closes the tab mid-download, drop the upstream request
      // too — an abandoned segment would otherwise hold a socket forever.
      signal: request.signal,
    });
  } catch {
    return Response.json({ error: 'upstream segment unreachable' }, { status: 504 });
  }

  if (response.status < 200 || response.status >= 300) {
    response.stream.destroy();
    return Response.json({ error: `upstream responded ${response.status}` }, { status: 502 });
  }

  const upstreamType = response.headers['content-type'];
  const contentType = typeof upstreamType === 'string' ? upstreamType : '';
  const outHeaders = new Headers();
  // The origin serves some segments with a script content type; the payload
  // is MPEG-TS either way, so it is normalised to what hls.js expects.
  outHeaders.set('content-type', contentType.startsWith('video/') ? contentType : 'video/mp2t');

  const length = response.headers['content-length'];
  if (typeof length === 'string') outHeaders.set('content-length', length);
  const rangeHeader = response.headers['content-range'];
  if (typeof rangeHeader === 'string') outHeaders.set('content-range', rangeHeader);
  outHeaders.set('accept-ranges', 'bytes');
  outHeaders.set('cache-control', 'no-store');

  const body = Readable.toWeb(response.stream) as ReadableStream<Uint8Array>;

  return new Response(body, {
    status: response.status === 206 ? 206 : 200,
    headers: outHeaders,
  });
}
