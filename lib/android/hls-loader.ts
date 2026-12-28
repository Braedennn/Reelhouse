// The native HLS loader: the Android stand-in for the server's manifest and
// segment proxies.
//
// The player is handed `reelhouse://` URLs and never sees an upstream host.
// The loader fetches each level through the native HTTP plugin (which is
// immune to CORS), rewrites a playlist's children to the same scheme so the
// next request also comes back here, and hands hls.js either the rewritten
// playlist text or the raw segment bytes.
//
// Three rules keep the ladder playable, all of them the server's own rules
// run on the other side of the wire:
//
//   - a child URI resolved path-first loses the base's query, and every
//     level of a host's ladder answers only with one live viewer token on
//     a clean path, so a same-origin child has its token stripped and the
//     playlist's own live token stamped back on;
//   - a master's children are themselves playlists, a media playlist's
//     children are segments and keys — the tag decides which fetch shape
//     the next request takes;
//   - a segment arrives as bytes, never as text: a text answer re-encoded
//     is a corrupted segment.

import type {
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext,
} from 'hls.js';
import { androidBinary, androidGet, requireHttpsUrl } from './http';

/**
 * The headers each stream expects, registered per source URL.
 *
 * Providers can require a Referer, Origin, user agent or source-specific token.
 * Exact source values win; playlist children inherit the origin's values.
 */
const ORIGIN_HEADERS = new Map<string, Record<string, string>>();
const SOURCE_HEADERS = new Map<string, Record<string, string>>();

/** Registers the exact headers a provider supplied for one media URL. */
export function registerSourceHeaders(
  streamUrl: string,
  headers: Record<string, string>,
): void {
  try {
    const url = requireHttpsUrl(streamUrl);
    const origin = new URL(url).origin;
    SOURCE_HEADERS.set(url, headers);
    ORIGIN_HEADERS.set(origin, headers);
  } catch {
    // An unparseable URL simply gets no provider headers.
  }
}

export function registerReferer(streamUrl: string, referer: string): void {
  registerSourceHeaders(streamUrl, { referer });
}

/** Marks the selected source as the header context for its playlist children. */
export function activateSourceHeaders(streamUrl: string): void {
  try {
    const url = requireHttpsUrl(streamUrl);
    const headers = SOURCE_HEADERS.get(url);
    if (headers) ORIGIN_HEADERS.set(new URL(url).origin, headers);
  } catch {
    // Validation is repeated by the native player before playback starts.
  }
}

/** Exact source values win; playlist children inherit their origin's values. */
export function sourceRequestHeaders(httpUrl: string): Record<string, string> {
  try {
    const url = requireHttpsUrl(httpUrl);
    const exact = SOURCE_HEADERS.get(url);
    // Never merge same-origin providers: their signed tokens and Origins are
    // source-specific, even when PlavioHD's /extract/ host is shared.
    if (exact) return { ...exact };
    return { ...ORIGIN_HEADERS.get(new URL(url).origin) };
  } catch {
    return {};
  }
}

export function schemeUrl(kind: 'man' | 'var' | 'seg', url: string): string {
  return `reelhouse://${kind}/${requireHttpsUrl(url).slice('https://'.length)}`;
}

/** `reelhouse://var/<host>/<path>` back to `https://<host>/<path>`. */
function toHttp(scheme: string): string {
  if (!/^reelhouse:\/\/(?:man|var|seg)\//.test(scheme)) {
    throw new Error('A native media URL is required');
  }
  return requireHttpsUrl(scheme.replace(/^reelhouse:\/\/(?:man|var|seg)\//, 'https://'));
}

export function originReferer(httpUrl: string): string | undefined {
  return sourceRequestHeaders(httpUrl).referer;
}

/** The token a stream URL carries, when it carries one. */
function tokenOf(url: string): string {
  try {
    return new URL(url).searchParams.get('token') ?? '';
  } catch {
    return '';
  }
}

/**
 * Resolves a playlist's child URI against the playlist's own URL and
 * schemes it up.
 *
 * A child URI is resolved path-first, which drops the base's query — and
 * every level of a host's ladder answers only with one live viewer token
 * on a clean path. A child on the base's own host therefore has whatever
 * token it arrived with stripped and the playlist's own live token
 * stamped on, the same rule the desktop's manifest route runs. A token
 * baked onto a child is stale by the time it is asked for, and a URL
 * carrying two is refused.
 */
function proxyUri(uri: string, baseUrl: string, childKind: 'var' | 'seg'): string {
  let absolute = requireHttpsUrl(new URL(uri, baseUrl).toString());
  const liveToken = tokenOf(baseUrl);
  if (liveToken) {
    try {
      if (new URL(absolute).origin === new URL(baseUrl).origin) {
        const stripped = absolute.replace(/([?&])token=[^&]*(?=&|$)/gi, '$1').replace(/[?&]$/, '');
        const separator = stripped.includes('?') ? '&' : '?';
        absolute = `${stripped}${separator}token=${encodeURIComponent(liveToken)}`;
      }
    } catch {
      // an unparseable base simply gets no token
    }
  }
  return schemeUrl(childKind, absolute);
}

/**
 * Rewrites every URI in a playlist to the loader's scheme.
 *
 * Which fetch shape a child takes follows the playlist it came from: a
 * master's children are themselves playlists (variants, renditions), a
 * media playlist's children are segments and keys — fetched as bytes.
 */
function rewritePlaylist(body: string, baseUrl: string, master: boolean): string {
  const childKind = master ? 'var' : 'seg';
  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        // URI attributes (subtitles, keys) carry a URL inside quotes.
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${proxyUri(uri, baseUrl, childKind)}"`);
      }
      return proxyUri(trimmed, baseUrl, childKind);
    })
    .join('\n');
}

/**
 * Builds the native loader as an hls.js loader subclass.
 *
 * Imported dynamically so hls.js stays out of the desktop bundle's eager
 * path; only the Android run asks for it.
 */
export async function nativeLoader(): Promise<unknown> {
  const hlsModule = await import('hls.js');
  const Hls = hlsModule.default;
  const LoadStats = hlsModule.LoadStats;

  class CapacitorLoader extends Hls.DefaultConfig.loader {
    private abandoned = false;
    private nativeCallbacks: LoaderCallbacks<LoaderContext> | null = null;
    private nativeContext: LoaderContext | null = null;

    override abort(): void {
      this.abandoned = true;
      // The plugin cannot cancel an individual native request, but hls.js is
      // released immediately and the eventual response is discarded.
      if (this.nativeCallbacks?.onAbort && this.nativeContext) {
        this.nativeCallbacks.onAbort(this.stats, this.nativeContext, null);
      }
      this.nativeCallbacks = null;
      this.nativeContext = null;
      super.abort();
    }

    override load(
      context: LoaderContext,
      _config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>,
    ): void {
      const url = context.url;
      if (!url.startsWith('reelhouse://')) {
        try {
          requireHttpsUrl(url);
        } catch (error) {
          callbacks.onError(
            { code: 0, text: error instanceof Error ? error.message : 'An HTTPS media URL is required' },
            context,
            null,
            this.stats,
          );
          return;
        }
        super.load(context, _config, callbacks);
        return;
      }

      this.abandoned = false;
      this.context = context;
      this.nativeCallbacks = callbacks;
      this.nativeContext = context;
      const stats = new LoadStats();
      this.stats = stats;
      stats.loading.start = performance.now();

      const http = toHttp(url);
      const referer = originReferer(http);
      const master = url.startsWith('reelhouse://man/');
      const isPlaylist = master || url.startsWith('reelhouse://var/');
      const headers: Record<string, string> = {
        ...sourceRequestHeaders(http),
        ...context.headers,
        ...(referer ? { referer } : {}),
      };
      if (context.rangeStart !== undefined) {
        headers.Range = `bytes=${context.rangeStart}-${context.rangeEnd ? context.rangeEnd - 1 : ''}`;
      }
      const timeoutMs = _config.loadPolicy.maxLoadTimeMs || _config.timeout || 15_000;

      const fail = (code: number, text: string) => {
        if (this.abandoned) return;
        stats.loading.end = performance.now();
        callbacks.onError({ code, text }, context, null, stats);
      };
      const succeed = (data: string | ArrayBuffer, bytes: number) => {
        if (this.abandoned) return;
        const end = performance.now();
        // Native HTTP resolves after the body arrives. Count the full request
        // as transfer time rather than reporting a fictitious instant rung.
        stats.loading.first = stats.loading.start;
        stats.loading.end = end;
        stats.loaded = stats.total = bytes;
        stats.chunkCount = 1;
        stats.bwEstimate = (bytes * 8_000) / Math.max(1, end - stats.loading.start);
        callbacks.onSuccess({ url: http, data }, stats, context, null);
      };

      if (!isPlaylist) {
        androidBinary(http, { headers, timeoutMs })
          .then((response) => {
            if (response.status < 200 || response.status >= 300) {
              fail(response.status, `upstream answered ${response.status}`);
              return;
            }
            succeed(response.bytes.buffer as ArrayBuffer, response.bytes.byteLength);
          })
          .catch((error: Error) => fail(0, error.message));
        return;
      }

      androidGet(http, { headers, timeoutMs })
        .then((response) => {
          if (response.status < 200 || response.status >= 300) {
            fail(response.status, `upstream answered ${response.status}`);
            return;
          }
          succeed(
            rewritePlaylist(response.body, http, master),
            new TextEncoder().encode(response.body).byteLength,
          );
        })
        .catch((error: Error) => fail(0, error.message));
    }
  }

  return CapacitorLoader;
}