// A small, predictable HTTP client for upstream calls.
//
// Why not the global `fetch`? This server runs for hours inside Electron, and
// the global dispatcher degrades over time: sockets get reused after a CDN has
// closed them, and requests then hang until they time out. The symptom is a
// server that resolves streams fine on a fresh boot and returns nothing after
// an hour.
//
// This client owns its sockets (one agent, a bounded pool), enforces a hard
// deadline per request, and retries once on a transient network error. It is
// deliberately independent of Next.js' patched fetch so that route handlers
// and the resolver behave identically.

import http from 'node:http';
import https from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { isSafePublicUrl } from '@/lib/server/origins';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const UA_APPENDIX = ' Reelhouse/1.0';

/** One pool for every upstream host, with a hard cap on parallel sockets. */
const secureAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 5_000,
  maxSockets: 24,
  maxFreeSockets: 12,
  timeout: 30_000,
  scheduling: 'lifo',
});

const plainAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 5_000,
  maxSockets: 8,
  maxFreeSockets: 4,
  timeout: 30_000,
  scheduling: 'lifo',
});

const MAX_TEXT_BYTES = 8 * 1024 * 1024;

/** How many redirects a single request may follow. */
const MAX_REDIRECTS = 3;

export class UpstreamError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
  }
}

export interface UpstreamOptions {
  readonly headers?: Record<string, string>;
  readonly method?: 'GET' | 'HEAD';
  readonly timeoutMs?: number;
  /** Extra attempts after a network-level failure (HTTP errors are not retried). */
  readonly retries?: number;
  /** Aborts the request when the caller goes away. */
  readonly signal?: AbortSignal;
}

export interface UpstreamTextResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
  /** The final URL after redirects, when the transport reports one. */
  readonly url?: string;
}

export interface UpstreamStreamResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly stream: IncomingMessage;
}

export interface UpstreamPeekResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  /** The first bytes of the resource. */
  readonly head: Buffer;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

const ORIGIN_SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'cookie2',
  'host',
  'origin',
  'proxy-authorization',
  'referer',
]);

function publicHttpUrl(raw: string | URL): URL {
  const url = new URL(raw);
  if (!isSafePublicUrl(url.toString())) {
    throw new UpstreamError('upstream URL must use HTTP(S) and a public destination');
  }
  return url;
}

function withoutOriginSensitiveHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return headers;
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !ORIGIN_SENSITIVE_HEADERS.has(name.toLowerCase())),
  );
}

function requestOnce(url: URL, options: UpstreamOptions): Promise<IncomingMessage> {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const transport = secure ? https : http;
    const timeoutMs = options.timeoutMs ?? 8_000;

    let settled = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let request: http.ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    const controller = new AbortController();

    const onAbort = () => {
      controller.abort();
      fail(new UpstreamError('aborted'));
    };
    const cleanup = () => {
      if (deadline !== undefined) clearTimeout(deadline);
      options.signal?.removeEventListener('abort', onAbort);
    };
    const fail = (error: Error) => {
      cleanup();
      response?.destroy(error);
      request?.destroy();
      if (settled) return;
      settled = true;
      reject(error);
    };

    const settle = (incoming: IncomingMessage) => {
      if (settled) {
        incoming.resume();
        return;
      }
      settled = true;
      response = incoming;
      if (deadline !== undefined) clearTimeout(deadline);
      // The body has its own deadline below. Keep client-abort handling until
      // the body closes, then release the listener with the request.
      incoming.once('close', cleanup);
      incoming.once('end', cleanup);
      resolve(incoming);
    };

    deadline = setTimeout(() => {
      controller.abort();
      fail(new UpstreamError(`upstream timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    request = transport.request(url, {
      agent: secure ? secureAgent : plainAgent,
      method: options.method ?? 'GET',
      headers: {
        'user-agent': `${USER_AGENT}${UA_APPENDIX}`,
        'accept-language': 'en-US,en;q=0.9',
        ...options.headers,
      },
      signal: controller.signal,
    });

    request.on('error', (error) => fail(error));
    request.on('response', settle);
    request.end();
  });
}

async function requestWithRetry(url: URL, options: UpstreamOptions): Promise<IncomingMessage> {
  const attempts = Math.max(0, options.retries ?? 1) + 1;
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await requestOnce(url, options);
    } catch (error) {
      lastError = error;
      // A caller-driven abort is final — retrying would ignore the intent.
      if (error instanceof UpstreamError && error.message === 'aborted') throw error;
      if (attempt < attempts - 1) await sleep(250 * (attempt + 1));
    }
  }

  throw lastError instanceof Error ? lastError : new UpstreamError('upstream request failed');
}

/**
 * Issues a request and follows any redirects it answers with.
 *
 * A GET that answers 301/302/307 is not an answer, so the request is re-issued
 * at the new location. This is routine, not exceptional: Cinemeta redirects
 * several catalog paths, and archive.org hands every download URL to the node
 * host that actually stores the file.
 *
 * The caller gets the final response only. The redirect is never handed to the
 * renderer, so a cross-host hop cannot turn into a mixed-content or CORS
 * problem in the player.
 */
async function requestFollowingRedirects(
  url: string,
  options: UpstreamOptions,
): Promise<{ response: IncomingMessage; finalUrl: string }> {
  let target = publicHttpUrl(url);
  let headers = options.headers;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await requestWithRetry(target, { ...options, headers });
    const location = response.headers.location;

    if (isRedirect(response.statusCode ?? 0) && typeof location === 'string' && location.length > 0) {
      response.destroy();
      if (hop === MAX_REDIRECTS) {
        throw new UpstreamError('too many redirects');
      }
      const next = publicHttpUrl(new URL(location, target));
      if (next.origin !== target.origin) {
        headers = withoutOriginSensitiveHeaders(headers);
      }
      target = next;
      continue;
    }

    return { response, finalUrl: target.toString() };
  }

  throw new UpstreamError('too many redirects');
}

/** A hard body deadline for buffered responses, including drip-feeding hosts. */
function watchBufferedBody(
  response: IncomingMessage,
  timeoutMs: number,
  signal?: AbortSignal,
): () => void {
  const timer = setTimeout(() => {
    response.destroy(new UpstreamError(`upstream body timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  const onAbort = () => response.destroy(new UpstreamError('aborted'));
  signal?.addEventListener('abort', onAbort, { once: true });

  const cleanup = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    response.off('end', cleanup);
    response.off('close', cleanup);
    response.off('error', cleanup);
  };
  response.once('end', cleanup);
  response.once('close', cleanup);
  response.once('error', cleanup);
  if (signal?.aborted) onAbort();
  return cleanup;
}

/** Streamed media gets an idle deadline; a long MP4 may legitimately run for hours. */
function watchStreamedBody(
  response: IncomingMessage,
  timeoutMs: number,
  signal?: AbortSignal,
): void {
  // The response drops its socket reference when it closes, so retain it for
  // clearing the idle timer instead of calling response.setTimeout afterward.
  const socket = response.socket;
  const onAbort = () => response.destroy(new UpstreamError('aborted'));
  const onIdle = () => {
    response.destroy(new UpstreamError(`upstream body was idle for ${timeoutMs}ms`));
  };
  const cleanup = () => {
    socket?.setTimeout(0);
    response.off('timeout', onIdle);
    signal?.removeEventListener('abort', onAbort);
    response.off('end', cleanup);
    response.off('close', cleanup);
  };
  if (socket) response.setTimeout(timeoutMs, onIdle);
  signal?.addEventListener('abort', onAbort, { once: true });
  response.once('end', cleanup);
  response.once('close', cleanup);
  if (signal?.aborted) onAbort();
}

/** Fetches a small resource as text, following up to three redirects. */
export async function upstreamText(
  url: string,
  options: UpstreamOptions = {},
): Promise<UpstreamTextResult> {
  const { response, finalUrl } = await requestFollowingRedirects(url, { ...options, method: 'GET' });

  const chunks: Buffer[] = [];
  let size = 0;
  const done = watchBufferedBody(response, options.timeoutMs ?? 8_000, options.signal);
  try {
    for await (const chunk of response) {
      const buffer = chunk as Buffer;
      size += buffer.length;
      if (size > MAX_TEXT_BYTES) {
        response.destroy();
        throw new UpstreamError('upstream response too large');
      }
      chunks.push(buffer);
    }
  } catch (error) {
    response.destroy();
    throw error;
  } finally {
    done();
  }

  return {
    status: response.statusCode ?? 0,
    headers: response.headers,
    body: Buffer.concat(chunks).toString('utf8'),
    url: finalUrl,
  };
}

/**
 * Opens a streamed response. The caller owns the stream and must consume or
 * destroy it — otherwise the socket leaks and the pool degrades.
 */
export async function upstreamStream(
  url: string,
  options: UpstreamOptions = {},
): Promise<UpstreamStreamResult> {
  const { response } = await requestFollowingRedirects(url, options);
  if (options.signal?.aborted) {
    response.destroy();
    throw new UpstreamError('aborted');
  }
  watchStreamedBody(response, options.timeoutMs ?? 8_000, options.signal);
  return { status: response.statusCode ?? 0, headers: response.headers, stream: response };
}

/**
 * Fetches only the beginning of a resource.
 *
 * A ranged GET keeps the answer small; a server that ignores the range is cut
 * off after its first chunk, so a multi-megabyte file never has to be
 * downloaded just to look at its first bytes.
 */
export async function upstreamPeek(
  url: string,
  bytes = 376,
  options: UpstreamOptions = {},
): Promise<UpstreamPeekResult> {
  const limit = Math.max(1, Math.min(bytes, 512 * 1024));
  const { response } = await requestFollowingRedirects(url, {
    ...options,
    headers: { ...options.headers, range: `bytes=0-${limit - 1}` },
  });

  const chunks: Buffer[] = [];
  let size = 0;
  const done = watchBufferedBody(response, options.timeoutMs ?? 8_000, options.signal);
  try {
    for await (const chunk of response) {
      const buffer = chunk as Buffer;
      chunks.push(buffer);
      size += buffer.length;
      if (size >= limit) break;
    }
  } catch {
    // A truncated answer still says what the resource starts with.
  } finally {
    done();
    response.destroy();
  }

  return {
    status: response.statusCode ?? 0,
    headers: response.headers,
    head: Buffer.concat(chunks).subarray(0, limit),
  };
}
