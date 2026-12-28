// Registry of upstream origins the resolver has approved.
//
// The media proxies relay bytes from hosts they know: the hosts the provider
// list declares, plus — for a title hosted somewhere else — the single origin
// the resolver discovered while resolving it. A caller cannot smuggle an
// arbitrary URL through `u=`, so a proxy cannot be turned into a request for
// an internal address of the machine or the network.

const APPROVED = new Map<string, number>();
const TTL_MS = 30 * 60_000;
const MAX_ENTRIES = 256;

function safeOrigin(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return url.origin;
}

export function approveOrigin(raw: string): void {
  const origin = safeOrigin(raw);
  if (!origin) return;
  APPROVED.set(origin, Date.now() + TTL_MS);
  if (APPROVED.size <= MAX_ENTRIES) return;
  const oldest = [...APPROVED.entries()].sort((a, b) => a[1] - b[1]);
  for (const [entry] of oldest.slice(0, APPROVED.size - MAX_ENTRIES)) {
    APPROVED.delete(entry);
  }
}

export function isApprovedOrigin(raw: string): boolean {
  const origin = safeOrigin(raw);
  if (!origin) return false;
  const expires = APPROVED.get(origin);
  if (!expires) return false;
  if (Date.now() > expires) {
    APPROVED.delete(origin);
    return false;
  }
  return true;
}

/**
 * Rejects URLs that point back into the machine or a private network.
 *
 * A provider's own data must never be able to make this server fetch an
 * internal address — that would turn a playlist into a port scanner.
 */
export function isSafePublicUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase();
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (host.startsWith('[') || host.includes(':')) return false; // IPv6 literal
  if (/^(10\.|127\.|0\.|169\.254\.|192\.168\.)/.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  return true;
}
