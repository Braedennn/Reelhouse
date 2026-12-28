// The embedded-hosts scraper — the app's own HD source, built the way an
// anime streaming app builds its server list: a table of embed hosts keyed
// by the catalog's own id (here the IMDb id), each resolved through a small
// pipeline of page hops, a gated JSON API and, where a host encrypts its
// source list, a WebAssembly decryptor.
//
// The proven chain (vidsrc.sh family) looks like this:
//
//   1. outer embed page     https://vidsrc.sh/embed/movie/tt1375666/
//                           (tv: /embed/tv/tt…/S-E/, S and E 1-based)
//   2. gate                 <data-api>/vs_src.php?type=movie&id=tt1375666
//                           -> {"src":"https://<player host>/embed/…?vs=TOKEN"}
//   3. landing page         {src}                        Referer: vidsrc.sh
//   4. player page          {CFG.playerUrl}              Referer: landing
//                           -> window.CONFIG { api, apiToken }
//   5. stream API           {CONFIG.api}&api_token={apiToken}
//                           -> { vs:{w, wasm_url|wasm}, data:{stream_urls} }
//   6. decrypt              stream_urls is base64(nonce||ciphertext); the wasm
//                           named by vs.wasm_url (per-5-minute window) is
//                           instantiated and run — the same thing the site's
//                           vsdec.js does in the browser
//   7. viewer tokens        every stream host answers <host>/generate.php
//                           with a token that replaces __TOKEN__ in the URL
//
// Two rules keep this well-behaved:
//
//   - the gate mints tokens under a short-window budget and answers 403 when
//     it is momentarily spent, so results are cached and chain runs are
//     serialised behind a small pace
//   - the stream URLs that leave this file are stamped with their viewer
//     token; everything else (the apiToken, the wasm) never leaves the server

import { upstreamText } from '@/lib/server/upstream';
import { qualityLabel } from '@/lib/quality';
import type {
  Provider,
  ProviderEpisode,
  ProviderQuery,
  ProviderSourceCandidate,
} from '@/lib/server/providers/types';

const EMBED_BASE = 'https://vidsrc.sh';
const PAGE_TIMEOUT_MS = 8_000;
const GATE_RETRIES = [1_500, 4_000];
const CACHE_TTL_MS = 10 * 60_000;
const CHAIN_PACE_MS = 1_200;

const IMDB_ID = /^tt\d+$/;

/* ------------------------------------------------------------------ */
/* Fetching                                                             */
/* ------------------------------------------------------------------ */

interface Page {
  readonly status: number;
  readonly body: string;
  readonly url: string;
}

async function fetchPage(url: string, referer?: string): Promise<Page> {
  const response = await upstreamText(url, {
    headers: {
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      ...(referer ? { referer } : {}),
    },
    timeoutMs: PAGE_TIMEOUT_MS,
    retries: 0,
  });
  return { status: response.status, body: response.body, url: response.url ?? url };
}

/** A gate mint: retries a 403/429 a couple of times — the budget refills. */
async function fetchGate(url: string, referer?: string): Promise<Page> {
  let last: Page | null = null;
  for (let attempt = 0; attempt <= GATE_RETRIES.length; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, GATE_RETRIES[attempt - 1]));
    }
    const page = await fetchPage(url, referer);
    if (page.status !== 403 && page.status !== 429) return page;
    last = page;
  }
  return last as Page;
}

function unescapeEntities(value: string): string {
  return value.replace(/&/g, '&').replace(/\\u0026/gi, '&').replace(/\\\//g, '/');
}

/* ------------------------------------------------------------------ */
/* The wasm decryptor                                                   */
/* ------------------------------------------------------------------ */

/** Compiled decryptor per window id — the wasm rotates every 5 minutes. */
const DECRYPTORS = new Map<string, Promise<WebAssembly.Module>>();

function decryptorFor(vs: { w?: number; wasm_url?: string; wasm?: string }): Promise<WebAssembly.Module> | null {
  const key = vs.w != null ? `w:${vs.w}` : vs.wasm_url ? `u:${vs.wasm_url}` : null;
  if (!key) return null;
  const known = DECRYPTORS.get(key);
  if (known) return known;

  let compiled: Promise<WebAssembly.Module>;
  if (vs.wasm) {
    compiled = WebAssembly.compile(Buffer.from(vs.wasm, 'base64'));
  } else if (vs.wasm_url) {
    const url = vs.wasm_url;
    compiled = (async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`decryptor wasm answered ${response.status}`);
      return WebAssembly.compile(new Uint8Array(await response.arrayBuffer()));
    })();
  } else {
    return null;
  }

  // A module is only useful inside its window; drop old ones lazily.
  DECRYPTORS.set(key, compiled);
  if (DECRYPTORS.size > 4) {
    const oldest = DECRYPTORS.keys().next().value;
    if (oldest !== undefined && oldest !== key) DECRYPTORS.delete(oldest);
  }
  return compiled;
}

/**
 * Decrypts the API's encrypted stream_urls envelope.
 *
 * The envelope is base64(12-byte nonce || ciphertext). The wasm exposes
 * alloc(size) -> ptr and decrypt(ptr, len) -> len, writing the plaintext
 * back into its own linear memory right after the nonce — exactly the
 * calling convention vsdec.js uses in the browser.
 */
async function decryptStreamUrls(
  encrypted: string,
  vs: { w?: number; wasm_url?: string; wasm?: string },
): Promise<string[]> {
  const mod = decryptorFor(vs);
  if (!mod) throw new Error('stream envelope has no decryptor');
  const instance = await WebAssembly.instantiate(await mod, {});
  const exports = instance.exports as {
    alloc(size: number): number;
    decrypt(ptr: number, len: number): number;
    memory: WebAssembly.Memory;
  };

  const bytes = Buffer.from(encrypted, 'base64');
  const ptr = exports.alloc(bytes.length);
  new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
  const length = exports.decrypt(ptr, bytes.length);
  const plain = Buffer.from(exports.memory.buffer).subarray(ptr + 12, ptr + 12 + length).toString('utf8');
  return plain.split('\n').map((line) => line.trim()).filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Viewer tokens                                                        */
/* ------------------------------------------------------------------ */

/** viewer token per stream host, for one minted apiToken. */
const VIEWER_TOKENS = new Map<string, { at: number; token: string }>();

async function viewerTokenFor(host: string, apiToken: string, referer: string): Promise<string> {
  const key = `${host}|${apiToken}`;
  const known = VIEWER_TOKENS.get(key);
  if (known && Date.now() - known.at < CACHE_TTL_MS) return known.token;
  if (!apiToken) return '';

  const page = await fetchPage(`https://${host}/generate.php?api_token=${encodeURIComponent(apiToken)}`, referer);
  let token = page.status === 200 ? page.body.trim() : '';
  if (token.startsWith('{')) {
    try {
      const parsed = JSON.parse(token) as unknown;
      token = typeof parsed === 'string'
        ? parsed
        : typeof (parsed as { token?: string }).token === 'string'
          ? (parsed as { token: string }).token
          : typeof (parsed as { data?: string }).data === 'string'
            ? (parsed as { data: string }).data
            : '';
    } catch {
      // keep the raw text
    }
  }
  VIEWER_TOKENS.set(key, { at: Date.now(), token });
  if (VIEWER_TOKENS.size > 256) {
    const oldest = [...VIEWER_TOKENS.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) VIEWER_TOKENS.delete(oldest[0]);
  }
  return token;
}

function stampToken(url: string, token: string): string {
  if (!token) return url;
  if (url.includes('__TOKEN__')) return url.split('__TOKEN__').join(token);
  // The host's master playlist mints a token of its own onto every variant
  // line, and by the time the resolver asks the variant it is stale. Two
  // tokens on one URL is a refusal — the path wants exactly one, the
  // viewer's. Drop the baked one, keep every other query, stamp the fresh.
  const stripped = url.replace(/([?&])token=[^&]*(?=&|$)/gi, '$1').replace(/[?&]$/, '');
  const separator = stripped.includes('?') ? '&' : '?';
  return `${stripped}${separator}token=${encodeURIComponent(token)}`;
}

/* ------------------------------------------------------------------ */
/* The chain                                                            */
/* ------------------------------------------------------------------ */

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

function chainKey(query: ProviderQuery): string {
  return [query.id ?? '', query.season ?? '', query.episode ?? ''].join('|');
}

async function paceChain(): Promise<void> {
  const since = Date.now() - lastChainStartedAt;
  if (since < CHAIN_PACE_MS) {
    await new Promise((resolve) => setTimeout(resolve, CHAIN_PACE_MS - since));
  }
  lastChainStartedAt = Date.now();
}

/** Walks one embed host's pipeline end to end. */
async function runChain(query: ProviderQuery): Promise<ChainResult | null> {
  const imdb = query.id ?? '';

  // 1-2. The gate that mints the player URL. The data-api path is stable
  // (`type=movie&id=` / `type=tv&id=&season=&episode=`), so the gate is
  // called directly — fetching the outer embed page first makes the mint
  // refuse. If the format ever drifts, the outer page is re-read once for
  // the fresh data-api attribute.
  const isTv = query.kind === 'tv' && query.season !== undefined && query.episode !== undefined;
  const directPath = isTv
    ? `/vs_src.php?type=tv&id=${imdb}&season=${query.season}&episode=${query.episode}`
    : `/vs_src.php?type=movie&id=${imdb}`;

  let gate = await fetchGate(`${EMBED_BASE}${directPath}`);
  if (gate.status !== 200) {
    const embed = await fetchPage(
      `${EMBED_BASE}${isTv ? `/embed/tv/${imdb}/${query.season}-${query.episode}/` : `/embed/movie/${imdb}/`}`,
    );
    const dataApi = embed.status === 200 ? embed.body.match(/data-api="([^"]+)"/)?.[1] : undefined;
    if (!dataApi) return null;
    gate = await fetchGate(`${EMBED_BASE}${unescapeEntities(dataApi)}`);
  }
  if (gate.status !== 200) throw new Error(`gate answered ${gate.status} — mint refused`);
  let gateSrc: string | undefined;
  try {
    gateSrc = (JSON.parse(gate.body) as { src?: string }).src;
  } catch {
    gateSrc = undefined;
  }
  if (!gateSrc) return null;

  // 3-4. Landing page, then the player page that carries CONFIG. The
  // playerUrl inside CFG is relative to the player host — resolve it.
  const landing = await fetchPage(gateSrc, `${EMBED_BASE}/`);
  if (landing.status !== 200) return null;
  const playerUrl = landing.body.match(/"playerUrl":"([^"]+)"/)?.[1];
  if (!playerUrl) return null;
  const playerAbs = new URL(unescapeEntities(playerUrl), landing.url).toString();
  const playerPage = await fetchPage(playerAbs, gateSrc);
  if (playerPage.status !== 200) return null;

  const configText = playerPage.body.match(/window\.CONFIG = (\{.*?\});/s)?.[1];
  if (!configText) return null;
  let config: {
    api?: string;
    streamBase?: string;
    apiToken?: string;
    rateLimited?: boolean;
  };
  try {
    config = JSON.parse(unescapeEntities(configText)) as typeof config;
  } catch {
    return null;
  }
  if (config.rateLimited) throw new Error('upstream is rate limiting new players');

  // 5. The stream-data API, stamped with the single-use apiToken. Movies name
  // the full URL in CONFIG.api; TV carries a streamBase that the per-episode
  // URL is built from (the same shape the site's own player builds).
  const apiUrl = isTv
    ? `${config.streamBase}&season=${query.season}&episode=${query.episode}&stream_urls`
    : config.api;
  if (!apiUrl) return null;
  const api = await fetchGate(
    `${apiUrl}${apiUrl.includes('?') ? '&' : '?'}api_token=${encodeURIComponent(config.apiToken ?? '')}`,
    new URL(playerPage.url).origin + '/',
  );
  if (api.status !== 200) throw new Error(`stream API answered ${api.status}`);
  let payload: {
    status_code?: string | number;
    data?: { stream_urls?: string | string[] };
    vs?: { w?: number; wasm_url?: string; wasm?: string };
  };
  try {
    payload = JSON.parse(api.body) as typeof payload;
  } catch {
    return null;
  }
  const raw = payload.data?.stream_urls;
  if (!raw) {
    // The API answers HTTP 200 with a status_code in the body: an expired
    // token or a title it simply does not carry. Both mean "nothing here".
    return null;
  }

  // 6. Plain arrays pass through; strings are the encrypted envelope.
  const urls = typeof raw === 'string' ? await decryptStreamUrls(raw, payload.vs ?? {}) : raw;
  if (urls.length === 0) return null;

  return {
    urls,
    referer: new URL(playerPage.url).origin + '/',
    apiToken: config.apiToken ?? '',
  };
}

/** The chain, cached and single-flighted — the gate's budget is shared. */
async function chainFor(query: ProviderQuery): Promise<ChainResult | null> {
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

/* ------------------------------------------------------------------ */
/* The provider                                                         */
/* ------------------------------------------------------------------ */

function qualityFromUrl(url: string): string {
  const height = url.match(/(\d{3,4})p/)?.[1];
  if (height && Number(height) >= 360 && Number(height) <= 2160) return `${height}p`;
  return 'auto';
}

/**
 * HLS or a file?
 *
 * The host mints bare opaque paths (`/pl/<blob>`) that answer with an HLS
 * master playlist — the extension used to be there (`/master.m3u8`) and was
 * dropped this season. Judge by what is present instead of by an allowlist
 * of suffixes: only a real video-container extension makes it a file;
 * anything else is treated as a playlist, and the probe reads what the URL
 * actually answers with.
 */
function streamKindOf(url: string): 'hls' | 'mp4' {
  return /\.(?:mp4|m4v|mov|mkv|webm|m4s)(\?|$)/i.test(url) ? 'mp4' : 'hls';
}

/**
 * The widest rendition a stream's master playlist actually offers.
 *
 * Returns null when the manifest cannot be read: an unreadable stream can't
 * be classified either way.
 */
async function topWidthOf(url: string, referer: string): Promise<number | null> {
  const page = await fetchPage(url, referer);
  if (page.status !== 200) return null;
  let widest = 0;
  for (const match of page.body.matchAll(/RESOLUTION=(\d+)x(\d+)/gi)) {
    const width = Number(match[1]);
    if (Number.isFinite(width) && width > widest) widest = width;
  }
  return widest > 0 ? widest : null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'stream';
  }
}

export function createEmbedProvider(): Provider {
  return {
    id: 'embedded',
    label: 'HD scraper',
    // Above the Archive: this is the app's primary source. Below any
    // hand-written provider file: the user's own declarations come first.
    priority: 30,
    kinds: ['movie', 'tv'],

    async resolve(query: ProviderQuery): Promise<readonly ProviderEpisode[]> {
      if (!IMDB_ID.test(query.id ?? '')) return [];

      let chain: ChainResult | null;
      try {
        chain = await chainFor(query);
      } catch (error) {
        throw error instanceof Error ? error : new Error('scraper failed');
      }
      if (!chain) return [];

      // One viewer token per stream host, minted once and reused for every
      // URL on that host. A host that refuses is still offered — the
      // player's failover moves on to the next server.
      const tokens = new Map<string, Promise<string>>();
      const tokenFor = (host: string): Promise<string> => {
        let token = tokens.get(host);
        if (!token) {
          token = viewerTokenFor(host, chain.apiToken, chain.referer).catch(() => '');
          tokens.set(host, token);
        }
        return token;
      };

      const candidates: ProviderSourceCandidate[] = [];
      const seen = new Set<string>();
      const hosts = new Set(chain.urls.map((url) => hostOf(url)));

      let index = 0;
      for (const raw of chain.urls.slice(0, 12)) {
        const url = raw.replace(/\\u002F/gi, '/').trim();
        if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
        seen.add(url);
        index += 1;

        const host = hostOf(url);
        const token = await tokenFor(host);
        const stamped = stampToken(url, token);
        const kind = streamKindOf(stamped);

        candidates.push({
          url: stamped,
          kind,
          quality: qualityFromUrl(url),
          referer: chain.referer,
          subtitles: [],
          // Several streams often share one host — number them so the server
          // list reads "HD · Server 1", "HD · Server 2", …
          label:
            hosts.size > 1
              ? `HD · ${host}${index > 1 ? ` ${index}` : ''}`
              : chain.urls.length > 1
                ? `HD · Server ${index}`
                : 'HD',
        });
      }

      if (candidates.length === 0) return [];

      // HD first, honest fallback second. Each candidate's ladder is read
      // from its own manifest so the badge is the ladder's truth, not a
      // guess. Anything with a 1080p-class rung wins; only when the host
      // carries nothing that wide — an older episode that was recorded in
      // 720p and never re-mastered — does the best available rung serve.
      const checked = await Promise.all(
        candidates.map(async (candidate): Promise<ProviderSourceCandidate | null> => {
          if (candidate.kind !== 'hls') return { ...candidate, quality: 'auto' };
          const width = await topWidthOf(candidate.url, candidate.referer ?? '').catch(() => null);
          if (width === null) return null;
          return { ...candidate, quality: qualityLabel({ width }) };
        }),
      );
      const readable = checked.filter((candidate): candidate is ProviderSourceCandidate => candidate !== null);

      // Keep lower ladders as independent fallbacks. The resolver ranks them
      // below HD, but a readable 720p host is better than a dead 1080p one.
      const pool = readable;

      if (pool.length === 0) return [];

      return [
        {
          providerId: 'embedded',
          providerEpisodeId: `${query.id}:${query.season ?? 0}-${query.episode ?? 0}`,
          seasonNumber: query.kind === 'tv' ? (query.season ?? 1) : 0,
          episodeNumber: query.kind === 'tv' ? (query.episode ?? 1) : 0,
          title: query.episodeTitle,
          sources: pool,
        },
      ];
    },
  };
}
