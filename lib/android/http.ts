// The Android-side HTTP client.
//
// On the desktop app these requests go through node:http on the server. On
// Android there is no server: the WebView talks to the same hosts through
// Capacitor's native HTTP client, which is the only platform-specific part
// of this port — everything above it is the same async code.
//
// Buffers are Uint8Array, not Buffer: a WebView has no Node.

import {
  Capacitor,
  CapacitorHttp,
  type HttpResponse,
  type HttpResponseType,
} from '@capacitor/core';

const MAX_REDIRECTS = 5;
const MAX_BINARY_BYTES = 64 * 1024 * 1024;

export interface AndroidResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly bytes: Uint8Array;
  /** Final URL after native redirects, used to resolve playlist children. */
  readonly url?: string;
}

interface AndroidRequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  allowedOrigin?: string;
}

export function isAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/** Resolves and validates an upstream URL before native networking sees it. */
export function requireHttpsUrl(value: string, base?: string): string {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    throw new Error('A valid HTTPS URL is required');
  }
  if (url.protocol !== 'https:' || !url.hostname) {
    throw new Error('Only HTTPS URLs are supported');
  }
  return url.toString();
}

/** A header set as the upstream hosts expect it. */
function defaultHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
    ...extra,
  };
}

function responseHeader(response: HttpResponse, name: string): string | undefined {
  const key = Object.keys(response.headers ?? {}).find((entry) => entry.toLowerCase() === name);
  return key === undefined ? undefined : response.headers[key];
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/** Follows redirects explicitly so no intermediate hop can downgrade to HTTP. */
async function request(
  url: string,
  options: AndroidRequestOptions & { responseType: HttpResponseType },
): Promise<HttpResponse> {
  let currentUrl = requireHttpsUrl(url);
  const allowedOrigin = options.allowedOrigin === undefined
    ? undefined
    : new URL(requireHttpsUrl(options.allowedOrigin)).origin;
  const requireAllowedOrigin = (candidate: string) => {
    if (allowedOrigin !== undefined && new URL(candidate).origin !== allowedOrigin) {
      throw new Error('The resource redirected to an unexpected origin');
    }
  };
  requireAllowedOrigin(currentUrl);

  for (let redirectCount = 0; ; redirectCount += 1) {
    const response: HttpResponse = await CapacitorHttp.request({
      method: 'GET',
      url: currentUrl,
      // The native side expects an object rather than an omitted/null params field.
      params: {},
      headers: defaultHeaders(options.headers),
      responseType: options.responseType,
      connectTimeout: options.timeoutMs ?? 10_000,
      readTimeout: options.timeoutMs ?? 10_000,
      disableRedirects: true,
    });

    if (isRedirect(response.status)) {
      if (redirectCount >= MAX_REDIRECTS) throw new Error('Too many HTTP redirects');
      const location = responseHeader(response, 'location');
      if (!location?.trim()) throw new Error('An HTTP redirect had no destination');
      currentUrl = requireHttpsUrl(location.trim(), currentUrl);
      requireAllowedOrigin(currentUrl);
      continue;
    }

    const finalUrl = response.url ? requireHttpsUrl(response.url) : currentUrl;
    requireAllowedOrigin(finalUrl);
    return response;
  }
}

function toBytes(data: unknown, maxBytes: number): Uint8Array {
  let bytes: Uint8Array;
  if (typeof data === 'string') {
    // Native arraybuffer answers arrive base64-encoded. Check their decoded
    // size before allocating a second, potentially much larger JS string.
    const encoded = data.replace(/\s/g, '');
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    const decodedLength = Math.max(0, Math.floor((encoded.length * 3) / 4) - padding);
    if (decodedLength > maxBytes) throw new Error(`Binary response exceeds ${maxBytes} bytes`);
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  } else if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data);
  } else {
    throw new Error('Unexpected binary response');
  }
  if (bytes.byteLength > maxBytes) throw new Error(`Binary response exceeds ${maxBytes} bytes`);
  return bytes;
}

/** Fetches a resource as text. */
export async function androidGet(
  url: string,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<AndroidResponse> {
  const response = await request(url, { ...options, responseType: 'text' });
  const body = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
  return {
    status: response.status,
    headers: response.headers ?? {},
    body,
    bytes: new TextEncoder().encode(body),
    url: response.url || url,
  };
}

/** Fetches a resource's first bytes — the probe's peek. */
export async function androidPeek(
  url: string,
  bytes: number,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<AndroidResponse> {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('Peek size must be positive');
  const response = await request(url, {
    ...options,
    headers: { Range: `bytes=0-${bytes - 1}`, ...options.headers },
    responseType: 'arraybuffer',
  });
  const successful = response.status >= 200 && response.status < 300;
  const buffer = successful ? toBytes(response.data, MAX_BINARY_BYTES) : new Uint8Array();
  return {
    status: response.status,
    headers: response.headers ?? {},
    body: successful ? new TextDecoder().decode(buffer) : '',
    bytes: buffer,
    url: response.url || url,
  };
}

/** Fetches raw bytes, with a ceiling for media, keys, and the wasm decryptor. */
export async function androidBinary(
  url: string,
  options: AndroidRequestOptions & { maxBytes?: number } = {},
): Promise<AndroidResponse> {
  const maxBytes = options.maxBytes ?? MAX_BINARY_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error('Binary limit must be positive');
  const hasRange = Object.keys(options.headers ?? {}).some((name) => name.toLowerCase() === 'range');
  const response = await request(url, {
    ...options,
    headers: {
      ...(options.maxBytes !== undefined && !hasRange ? { Range: `bytes=0-${maxBytes - 1}` } : {}),
      ...options.headers,
    },
    responseType: 'arraybuffer',
  });
  const successful = response.status >= 200 && response.status < 300;
  return {
    status: response.status,
    headers: response.headers ?? {},
    body: '',
    bytes: successful ? toBytes(response.data, maxBytes) : new Uint8Array(),
    url: response.url || url,
  };
}
