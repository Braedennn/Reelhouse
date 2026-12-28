import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import { registerHooks } from 'node:module';
import test, { after, mock } from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      return nextResolve(
        new URL(`${specifier.slice(2)}.ts`, new URL('../', import.meta.url)).href,
        context,
      );
    }
    return nextResolve(specifier, context);
  },
});

const { createWebProvider } = await import('../lib/server/providers/web.ts');

const originalLookup = dns.lookup;
mock.method(dns, 'lookup', (hostname, options, callback) => {
  if (hostname === 'test' || hostname.endsWith('.test')) {
    const done = typeof options === 'function' ? options : callback;
    const all = typeof options === 'object' && options !== null && options.all;
    queueMicrotask(() => {
      if (all) done(null, [{ address: '127.0.0.1', family: 4 }]);
      else done(null, '127.0.0.1', 4);
    });
    return;
  }
  return originalLookup.call(dns, hostname, options, callback);
});
after(() => mock.restoreAll());

async function localServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return { server, url: `http://provider.test:${address.port}/` };
}

async function closeServer(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

test('lookalike hosts and different ports cannot inherit provider trust', async () => {
  const requests = [];
  const { server, url } = await localServer((request, response) => {
    requests.push(request.url);
    if (request.url?.startsWith('/search')) {
      const { port } = server.address();
      response.end(`
        <a href="http://provider.test.evil.test:${port}/watch/lookalike">Lookalike</a>
        <a href="http://provider.test:${port}@provider.test.evil.test:${port}/watch/userinfo">Userinfo</a>
        <a href="http://provider.test:${port}/watch/different-port">Different port</a>
      `);
      return;
    }
    response.end('<video src="http://media.test/private.mp4"></video>');
  });
  try {
    const provider = createWebProvider({
      id: 'web',
      label: 'Web',
      baseUrl: 'http://provider.test',
      searchUrl: `${url}search?q={query}`,
      headers: { Authorization: 'Bearer provider-secret' },
      kinds: ['movie'],
    });
    const episodes = await provider.resolve({ kind: 'movie', title: 'Example' });
    assert.deepEqual(episodes, []);
    assert.ok(requests.every((path) => path?.startsWith('/search')));
  } finally {
    await closeServer(server);
  }
});

test('same-origin provider paths still resolve normally', async () => {
  const { server, url } = await localServer((request, response) => {
    if (request.url?.startsWith('/search')) {
      response.end('<a href="/watch/movie">Movie</a>');
      return;
    }
    if (request.url === '/watch/movie') {
      response.end('<video src="http://media.test/movie.mp4"></video>');
      return;
    }
    response.writeHead(404);
    response.end();
  });
  try {
    const provider = createWebProvider({
      id: 'web',
      label: 'Web',
      baseUrl: url,
      searchUrl: '/search?q={query}',
      kinds: ['movie'],
    });
    const episodes = await provider.resolve({ kind: 'movie', title: 'Example' });
    assert.equal(episodes.length, 1);
    assert.equal(episodes[0].providerEpisodeId, `${url}watch/movie`);
    assert.equal(episodes[0].sources[0].url, 'http://media.test/movie.mp4');
  } finally {
    await closeServer(server);
  }
});
