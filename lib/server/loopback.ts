// The embedded server listens on loopback, but a website can still make a
// browser send requests to 127.0.0.1. Require a loopback Host and reject
// cross-site callers so DNS rebinding and another origin cannot drive it.

function hostname(authority: string): string | null {
  try {
    const url = new URL(`http://${authority}`);
    return url.username || url.password || url.pathname !== '/' ? null : url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isLoopbackHostname(value: string | null): boolean {
  return value === '127.0.0.1' || value === 'localhost' || value === '[::1]';
}

export function rejectNonLoopback(request: Request): Response | null {
  const host = request.headers.get('host') ?? '';
  if (!isLoopbackHostname(hostname(host))) {
    return Response.json({ error: 'loopback requests only' }, { status: 403 });
  }

  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host.toLowerCase() !== host.toLowerCase()) {
        return Response.json({ error: 'cross-origin requests are not allowed' }, { status: 403 });
      }
    } catch {
      return Response.json({ error: 'invalid request origin' }, { status: 403 });
    }
  }

  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json({ error: 'cross-site requests are not allowed' }, { status: 403 });
  }

  return null;
}
