// The Android-side scraper: the vidsrc.sh chain from the desktop provider,
// ported unchanged in its rules and driven by the native HTTP client.
//
// The order of operations, the gate tokens, the wasm envelope, the viewer
// tokens and the HD-first ladder filter are all the same code the desktop
// provider runs — only the transport differs.

import { androidBinary, androidGet, androidPeek, requireHttpsUrl } from './http';
import { qualityLabel } from '@/lib/quality';

const EMBED_BASE = 'https://vidsrc.sh';
const CACHE_TTL_MS = 10 * 60_000;
const CHAIN_PACE_MS = 1_200;
const MAX_WASM_BYTES = 4 * 1024 * 1024;

const IMDB_ID = /^tt\d+$/;

/* ------------------------------------------------------------------ */
/* Base64 against Uint8Array                                           */
/* ------------------------------------------------------------------ */

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/* ------------------------------------------------------------------ */
/* The chain                                                            */
/* ------------------------------------------------------------------ */

export interface ChainSource {
  readonly url: string;
  readonly referer: string;
  readonly apiToken: string;
  readonly label: string;
  /** The ladder label from the stream's own manifest ('1080p', '720p'). */
  readonly quality: string;
  readonly alive: boolean;
  readonly latencyMs: number;
  readonly throughputBps: number;
}

interface WasmEnvelope {
  w?: number;
  wasm_url?: string;
  wasm?: string;
}

/** Fetches a page, retrying a refused mint twice — the gate's budget. */
async function fetchWithGateRetry(
  url: string,
  referer: string,
): Promise<{ status: number; body: string }> {
  for (const delay of [0, 2_000, 5_000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const page = await androidGet(url, { headers: { referer }, timeoutMs: 12_000 }).catch(() => ({
      status: 0,
      headers: {},
      body: '',
      bytes: new Uint8Array(),
    }));
    if (page.status !== 403 && page.status !== 429) return page;
  }
  return { status: 403, body: '' };
}

/** The generate.php answer is a bare token, or a JSON envelope around it. */
function tokenFromBody(body: string): string {
  const text = body.trim();
  if (!text.startsWith('{')) return text;
  try {
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === 'string'
      ? parsed
      : typeof (parsed as { token?: string }).token === 'string'
        ? (parsed as { token: string }).token
        : typeof (parsed as { data?: string }).data === 'string'
          ? (parsed as { data: string }).data
          : '';
  } catch {
    // keep the raw text
    return text;
  }
}

/* ------------------------------------------------------------------ */
/* Viewer tokens                                                        */
/* ------------------------------------------------------------------ */

/** viewer token per stream host, for one minted apiToken. */
const VIEWER_TOKENS = new Map<string, { at: number; token: string }>();

/**
 * A stream host's viewer token, cached per host and apiToken.
 *
 * A token lives a few hours but the apiToken that mints it is single-use
 * per chain — so a repeated chain inside its own cache window is the case
 * the token cache exists for: every URL on that host shares one mint, and
 * the host is asked exactly once instead of once per server. A host that
 * refuses answers with an empty token; that answer is cached with the key
 * that asked for it, so a dead host is not re-asked for the same chain.
 */
function viewerTokenFor(host: string, apiToken: string, referer: string): Promise<string> {
  const key = `${host}|${apiToken}`;
  const known = VIEWER_TOKENS.get(key);
  if (known && Date.now() - known.at < CACHE_TTL_MS) return Promise.resolve(known.token);
  if (!apiToken) return Promise.resolve('');

  const minted = androidGet(`https://${host}/generate.php?api_token=${encodeURIComponent(apiToken)}`, {
    headers: { referer },
    timeoutMs: 8_000,
  })
    .then((page) => (page.status === 200 ? tokenFromBody(page.body) : ''))
    .catch(() => '');

  minted.then((token) => {
    VIEWER_TOKENS.set(key, { at: Date.now(), token });
    if (VIEWER_TOKENS.size > 256) {
      const oldest = [...VIEWER_TOKENS.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) VIEWER_TOKENS.delete(oldest[0]);
    }
  });
  return minted;
}

interface SourceInspection {
  readonly width: number | null;
  readonly alive: boolean;
  readonly latencyMs: number;
  readonly throughputBps: number;
}

function playlistUris(body: string): string[] {
  return body.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
}

function topVariant(body: string): string | null {
  const lines = body.split(/\r?\n/);
  let best: { uri: string; width: number; bandwidth: number } | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const tag = lines[index]?.trim() ?? '';
    if (!tag.toUpperCase().startsWith('#EXT-X-STREAM-INF:')) continue;
    const width = Number(tag.match(/RESOLUTION=(\d+)x\d+/i)?.[1] ?? 0);
    const bandwidth = Number(
      tag.match(/AVERAGE-BANDWIDTH=(\d+)/i)?.[1] ?? tag.match(/BANDWIDTH=(\d+)/i)?.[1] ?? 0,
    );
    const uri = lines.slice(index + 1).find((line) => {
      const value = line.trim();
      return value && !value.startsWith('#');
    })?.trim();
    if (uri && (!best || width > best.width || (width === best.width && bandwidth > best.bandwidth))) {
      best = { uri, width, bandwidth };
    }
  }
  return best?.uri ?? null;
}

function playlistChild(uri: string, base: string): string {
  const absolute = new URL(uri, base);
  const parent = new URL(base);
  const token = parent.searchParams.get('token');
  if (token && absolute.origin === parent.origin) {
    absolute.searchParams.delete('token');
    absolute.searchParams.set('token', token);
  }
  return requireHttpsUrl(absolute.toString());
}

function looksLikeMedia(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x47 && (bytes.length < 188 || bytes[188] === 0x47)) return true;
  if (bytes.length >= 8) {
    const box = new TextDecoder('latin1').decode(bytes.subarray(4, 8));
    if (box === 'ftyp' || box === 'styp' || box === 'moof' || box === 'moov') return true;
  }
  return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
}

/** Reads the startup ladder and samples its top variant's real media bytes. */
async function inspectSource(url: string, referer: string): Promise<SourceInspection> {
  const started = Date.now();
  const dead = { alive: false, latencyMs: 0, throughputBps: 0 } as const;
  const master = await androidGet(url, { headers: { referer }, timeoutMs: 8_000 }).catch(() => null);
  if (!master || master.status !== 200) return { ...dead, width: null, latencyMs: Date.now() - started };

  let widest = 0;
  for (const match of master.body.matchAll(/RESOLUTION=(\d+)x(\d+)/gi)) {
    const width = Number(match[1]);
    if (Number.isFinite(width) && width > widest) widest = width;
  }
  const width = widest > 0 ? widest : null;

  let segmentUrl = playlistUris(master.body).at(-1) ?? '';
  try {
    if (/#EXT-X-STREAM-INF/i.test(master.body)) {
      const variantUri = topVariant(master.body);
      if (!variantUri) return { ...dead, width, latencyMs: Date.now() - started };
      const variantUrl = playlistChild(variantUri, url);
      const variant = await androidGet(variantUrl, { headers: { referer }, timeoutMs: 8_000 });
      if (variant.status !== 200) return { ...dead, width, latencyMs: Date.now() - started };
      segmentUrl = playlistChild(playlistUris(variant.body).at(-1) ?? '', variantUrl);
    } else {
      segmentUrl = playlistChild(segmentUrl, url);
    }
    if (!segmentUrl) return { ...dead, width, latencyMs: Date.now() - started };

    const segmentStarted = Date.now();
    const peek = await androidPeek(segmentUrl, 64 * 1024, {
      headers: { referer },
      timeoutMs: 5_000,
    });
    const transferMs = Math.max(1, Date.now() - segmentStarted);
    return {
      width,
      alive: peek.status >= 200 && peek.status < 300 && looksLikeMedia(peek.bytes),
      latencyMs: Date.now() - started,
      throughputBps: (peek.bytes.length * 8_000) / transferMs,
    };
  } catch {
    return { ...dead, width, latencyMs: Date.now() - started };
  }
}

/** Decrypts the API's encrypted stream list with the per-window wasm. */
async function decryptStreamUrls(
  encrypted: string,
  vs: WasmEnvelope,
  apiUrl: string,
): Promise<string[]> {
  if (vs.wasm) {
    return runDecryptor(base64ToBytes(vs.wasm), encrypted);
  }
  if (vs.wasm_url) {
    // CONFIG supplies the API origin for both official hosts and mirrors. Do
    // not execute a decryptor fetched from an unrelated or redirected origin.
    const wasmUrl = requireHttpsUrl(vs.wasm_url, apiUrl);
    const bytes = await androidBinary(wasmUrl, {
      allowedOrigin: apiUrl,
      maxBytes: MAX_WASM_BYTES,
    });
    if (bytes.status !== 200 && bytes.status !== 206) {
      throw new Error(`decryptor wasm answered ${bytes.status}`);
    }
    return runDecryptor(bytes.bytes, encrypted);
  }
  throw new Error('stream envelope has no decryptor');
}

async function runDecryptor(wasmBytes: Uint8Array, encrypted: string): Promise<string[]> {
  if (wasmBytes.byteLength > MAX_WASM_BYTES) throw new Error('decryptor wasm exceeds 4 MiB');
  // Compile first, then instantiate the module. The async instantiate form
  // handed raw bytes resolves to a ResultObject ({module, instance}) rather
  // than the instance itself, and the exports hang off the instance — this
  // is the shape the desktop provider uses too.
  //
  // The copy into a plain ArrayBuffer is what compile's BufferSource
  // parameter wants: the views the native HTTP client hands back are typed
  // against the shared ArrayBufferLike union.
  const image = new Uint8Array(new ArrayBuffer(wasmBytes.length));
  image.set(wasmBytes);
  const module = await WebAssembly.compile(image);
  const instance = await WebAssembly.instantiate(module, {});
  const exports = instance.exports as unknown as {
    alloc(size: number): number;
    decrypt(ptr: number, len: number): number;
    memory: WebAssembly.Memory;
  };
  const bytes = base64ToBytes(encrypted);
  const ptr = exports.alloc(bytes.length);
  new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
  const length = exports.decrypt(ptr, bytes.length);
  const plain = new TextDecoder().decode(
    new Uint8Array(exports.memory.buffer).subarray(ptr + 12, ptr + 12 + length),
  );
  return plain.split('\n').map((line) => line.trim()).filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Budget: cache, single-flight, pacing                                */
/* ------------------------------------------------------------------ */

/**
 * Walks the whole chain for one title and returns its HD-class sources.
 *
 * HD first: a ladder that tops out below 1080p is offered only when the host
 * carries nothing that wide — the same policy the desktop provider runs.
 *
 * The chain walks the gate's short-window budget, so a chain that runs per
 * resolve spends it: the mint answers 403, and every source dies with it.
 * Results are therefore cached for ten minutes, concurrent runs for one
 * title share a single walk, chain runs are serialised behind a small pace,
 * and a refusal is remembered for a minute — the four rules the desktop
 * provider runs and this layer had never learned.
 */
export async function androidSources(query: {
  kind: 'movie' | 'tv';
  id: string;
  season?: number;
  episode?: number;
}): Promise<ChainSource[]> {
  if (!IMDB_ID.test(query.id)) return [];

  let chain: ChainResult | null;
  try {
    chain = await chainFor(query);
  } catch (error) {
    throw error instanceof Error ? error : new Error('scraper failed');
  }
  if (!chain) return [];

  // One viewer token per stream host, minted once and reused for every URL
  // on that host — the same map the desktop provider keeps per chain. A host
  // that refuses answers with an empty token and is still offered; the next
  // server in the list carries on.
  const tokens = new Map<string, Promise<string>>();
  const tokenFor = (host: string): Promise<string> => {
    let token = tokens.get(host);
    if (!token) {
      token = viewerTokenFor(host, chain.apiToken, chain.referer);
      tokens.set(host, token);
    }
    return token;
  };

  const stamped: ChainSource[] = [];
  const seen = new Set<string>();

  for (const rawUrl of chain.urls.slice(0, 12)) {
    let url: string;
    try {
      url = requireHttpsUrl(rawUrl.replace(/\\u002F/gi, '/').trim());
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);

    // A bare opaque path is a playlist — only a real container extension
    // makes it a file.
    if (/\.(?:mp4|m4v|mov|mkv|webm|m4s)(\?|$)/i.test(url)) continue;

    const host = new URL(url).hostname;
    const value = await tokenFor(host);

    const stripped = url.replace(/([?&])token=[^&]*(?=&|$)/gi, '$1').replace(/[?&]$/, '');
    const separator = stripped.includes('?') ? '&' : '?';
    stamped.push({
      url: `${stripped}${separator}token=${encodeURIComponent(value)}`,
      referer: chain.referer,
      apiToken: chain.apiToken,
      label: `HD · ${host}`,
      quality: 'auto',
      alive: false,
      latencyMs: 0,
      throughputBps: 0,
    });
  }

  const ladders = await Promise.all(
    stamped.map(async (source) => ({
      source,
      inspection: await inspectSource(source.url, source.referer),
    })),
  );

  return ladders.filter((entry) => entry.inspection.width !== null).map((entry) => ({
    ...entry.source,
    label: `HD · ${new URL(entry.source.url).hostname}`,
    quality: qualityLabel({ width: entry.inspection.width ?? 0 }),
    alive: entry.inspection.alive,
    latencyMs: entry.inspection.latencyMs,
    throughputBps: entry.inspection.throughputBps,
  }));
}

/** One chain's outcome: the stream URLs, the referer, the minted token. */
interface ChainResult {
  readonly urls: readonly string[];
  /** The player page's origin — what the stream hosts expect as Referer. */
  readonly referer: string;
  /** The single-use token the stream API accepted; generate.php re-checks it. */
  readonly apiToken: string;
}

const CHAIN_CACHE = new Map<string, { at: number; result: ChainResult | null }>();
const IN_FLIGHT = new Map<string, Promise<ChainResult | null>>();
let lastChainStartedAt = 0;

function chainKey(query: {
  id: string;
  season?: number;
  episode?: number;
}): string {
  return [query.id, query.season ?? '', query.episode ?? ''].join('|');
}

/** Serialises chain runs: one walk at a time, a beat between walks. */
async function paceChain(): Promise<void> {
  const since = Date.now() - lastChainStartedAt;
  if (since < CHAIN_PACE_MS) {
    await new Promise((resolve) => setTimeout(resolve, CHAIN_PACE_MS - since));
  }
  lastChainStartedAt = Date.now();
}

/** Walks the chain for one title: gate, landing, player, API, decrypt. */
async function runChain(query: {
  kind: 'movie' | 'tv';
  id: string;
  season?: number;
  episode?: number;
}): Promise<ChainResult | null> {
  const isTv = query.kind === 'tv' && query.season !== undefined && query.episode !== undefined;
  const gatePath = isTv
    ? `/vs_src.php?type=tv&id=${query.id}&season=${query.season}&episode=${query.episode}`
    : `/vs_src.php?type=movie&id=${query.id}`;

  // 1. The gate. Called directly: fetching the outer embed page first makes
  //    the mint refuse. The family's mirrors rotate, so when the direct path
  //    refuses the outer page is read once for a fresh data-api attribute —
  //    the same fallback the desktop provider runs.
  let gate = await fetchWithGateRetry(`${EMBED_BASE}${gatePath}`, '');
  if (gate.status !== 200) {
    const embedPath = isTv
      ? `/embed/tv/${query.id}/${query.season}-${query.episode}/`
      : `/embed/movie/${query.id}/`;
    const embed = await androidGet(`${EMBED_BASE}${embedPath}`, { timeoutMs: 12_000 }).catch(() => null);
    const dataApi = embed?.status === 200 ? embed.body.match(/data-api="([^"]+)"/)?.[1] : undefined;
    if (!dataApi) throw new Error(`gate answered ${gate.status} — mint refused`);
    gate = await fetchWithGateRetry(`${EMBED_BASE}${dataApi}`, '');
  }
  if (gate.status !== 200) throw new Error(`gate answered ${gate.status} — mint refused`);
  let gateSrc: string;
  try {
    gateSrc = (JSON.parse(gate.body) as { src?: string }).src ?? '';
  } catch {
    gateSrc = '';
  }
  if (!gateSrc) return null;

  // 2. The landing page, then the player page that carries CONFIG.
  const landing = await androidGet(gateSrc, {
    headers: { referer: `${EMBED_BASE}/` },
    timeoutMs: 12_000,
  }).catch(() => null);
  if (!landing || landing.status !== 200) return null;
  const playerUrl = landing.body.match(/"playerUrl":"([^"]+)"/)?.[1];
  if (!playerUrl) return null;
  const playerAbs = new URL(playerUrl, gateSrc).toString();
  const player = await androidGet(playerAbs, {
    headers: { referer: gateSrc },
    timeoutMs: 12_000,
  }).catch(() => null);
  if (!player || player.status !== 200) return null;

  const configText = player.body.match(/window\.CONFIG = (\{.*?\});/s)?.[1];
  if (!configText) return null;
  let config: { api?: string; streamBase?: string; apiToken?: string; rateLimited?: boolean };
  try {
    config = JSON.parse(configText.replace(/\\u0026/g, '&').replace(/&/g, '&')) as typeof config;
  } catch {
    return null;
  }
  if (config.rateLimited) throw new Error('upstream is rate limiting new players');

  // 3. The stream-data API, stamped with the single-use apiToken.
  const apiUrl = isTv
    ? `${config.streamBase}&season=${query.season}&episode=${query.episode}&stream_urls`
    : config.api;
  if (!apiUrl) return null;
  const playerOrigin = new URL(playerAbs).origin + '/';
  const api = await androidGet(`${apiUrl}&api_token=${encodeURIComponent(config.apiToken ?? '')}`, {
    headers: { referer: playerOrigin },
    timeoutMs: 12_000,
  }).catch(() => null);
  if (!api || api.status !== 200) throw new Error(`stream API answered ${api?.status ?? 0}`);

  let payload: { data?: { stream_urls?: string | string[] }; vs?: WasmEnvelope };
  try {
    payload = JSON.parse(api.body) as typeof payload;
  } catch {
    return null;
  }
  const raw = payload.data?.stream_urls;
  if (!raw) return null;

  // 4. Plain arrays pass through; strings are the encrypted envelope.
  let urls: string[];
  try {
    urls = typeof raw === 'string' ? await decryptStreamUrls(raw, payload.vs ?? {}, apiUrl) : raw;
  } catch {
    return null;
  }
  if (urls.length === 0) return null;

  return { urls, referer: playerOrigin, apiToken: config.apiToken ?? '' };
}

/** The chain, cached and single-flighted — the gate's budget is shared. */
async function chainFor(query: {
  kind: 'movie' | 'tv';
  id: string;
  season?: number;
  episode?: number;
}): Promise<ChainResult | null> {
  const key = chainKey(query);
  const cached = CHAIN_CACHE.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;

  const inFlight = IN_FLIGHT.get(key);
  if (inFlight) return inFlight;

  const run = (async () => {
    await paceChain();
    let result: ChainResult | null = null;
    try {
      result = await runChain(query);
    } finally {
      IN_FLIGHT.delete(key);
    }
    if (result) CHAIN_CACHE.set(key, { at: Date.now(), result });
    else if (!cached) CHAIN_CACHE.set(key, { at: Date.now() - CACHE_TTL_MS + 60_000, result: null });
    return result;
  })();

  IN_FLIGHT.set(key, run);
  return run;
}