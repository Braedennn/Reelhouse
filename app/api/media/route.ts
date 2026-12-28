// The progressive media proxy.
//
// Not every source is HLS. A plain MP4 is served by this route, which
// forwards the Range header so the player can seek without downloading the
// whole file first.
//
// GET /api/media?s=<source_id>

import { Readable } from 'node:stream';
import { upstreamStream } from '@/lib/server/upstream';
import { rejectNonLoopback } from '@/lib/server/loopback';
import { upstreamFor } from '@/lib/server/resolver';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 20_000;
const ID = /^[a-zA-Z0-9._-]{1,80}$/;

export async function GET(request: Request) {
  const rejected = rejectNonLoopback(request);
  if (rejected) return rejected;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('s') ?? '';

  if (!ID.test(id)) {
    return Response.json({ error: 'unsupported source reference' }, { status: 400 });
  }

  const record = upstreamFor(id);
  if (!record) {
    return Response.json({ error: 'source is no longer available' }, { status: 404 });
  }

  const headers: Record<string, string> = { ...record.headers };
  if (record.referer) headers.referer = record.referer;
  const range = request.headers.get('range');
  if (range) headers.range = range;

  let response: Awaited<ReturnType<typeof upstreamStream>>;
  try {
    response = await upstreamStream(record.url, {
      headers,
      timeoutMs: TIMEOUT_MS,
      retries: 1,
      signal: request.signal,
    });
  } catch {
    return Response.json({ error: 'upstream media unreachable' }, { status: 504 });
  }

  if (response.status < 200 || response.status >= 300) {
    response.stream.destroy();
    return Response.json({ error: `upstream responded ${response.status}` }, { status: 502 });
  }

  const outHeaders = new Headers();
  const upstreamType = response.headers['content-type'];
  outHeaders.set(
    'content-type',
    typeof upstreamType === 'string' && upstreamType.startsWith('video/')
      ? upstreamType
      : 'video/mp4',
  );

  for (const header of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const value = response.headers[header];
    if (typeof value === 'string') outHeaders.set(header, value);
  }
  outHeaders.set('accept-ranges', 'bytes');
  outHeaders.set('cache-control', 'no-store');

  const body = Readable.toWeb(response.stream) as ReadableStream<Uint8Array>;

  return new Response(body, {
    status: response.status === 206 ? 206 : 200,
    headers: outHeaders,
  });
}
