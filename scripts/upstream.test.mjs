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

const { upstreamStream, upstreamText } = await import('../lib/server/upstream.ts');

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

async function localServer(handler, hostname = 'upstream.test') {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    url: `http://${hostname}:${address.port}/`,
    loopbackUrl: `http://127.0.0.1:${address.port}/`,
  };
}

async function closeServer(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

test('a buffered response that stalls after its headers still times out', async () => {
  const { server, url } = await localServer((_request, response) => {
    response.writeHead(200, { 'content-length': '100' });
    response.write('partial');
  });
  try {
    const started = Date.now();
    await assert.rejects(
      upstreamText(url, { timeoutMs: 250, retries: 0 }),
      /body timed out/,
    );
    assert.ok(Date.now() - started < 2_000, 'the body deadline must be a hard deadline');
  } finally {
    await closeServer(server);
  }
});

test('a media stream is aborted after its body goes idle', async () => {
  const { server, url } = await localServer((_request, response) => {
    response.writeHead(200, { 'content-length': '100' });
    response.write('partial');
  });
  try {
    const { stream } = await upstreamStream(url, { timeoutMs: 250, retries: 0 });
    await assert.rejects(async () => {
      for await (const _chunk of stream) {
        // The server deliberately leaves the remainder open.
      }
    }, /body was idle/);
  } finally {
    await closeServer(server);
  }
});

test('a completed media response cleans up after releasing its socket', async () => {
  const payload = Buffer.alloc(64 * 1024, 1);
  const { server, url } = await localServer((_request, response) => {
    response.writeHead(200, { 'content-length': String(payload.length) });
    response.end(payload);
  });
  try {
    const { stream } = await upstreamStream(url, { timeoutMs: 250, retries: 0 });
    let received = 0;
    for await (const chunk of stream) received += chunk.length;
    assert.equal(received, payload.length);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    await closeServer(server);
  }
});

test('the deadline before response headers remains enforced', async () => {
  const { server, url } = await localServer(() => {
    // Deliberately never answer.
  });
  try {
    await assert.rejects(
      upstreamText(url, { timeoutMs: 250, retries: 0 }),
      /upstream timed out/,
    );
  } finally {
    await closeServer(server);
  }
});

test('a redirect to a loopback destination is refused before connecting', async () => {
  let privateRequests = 0;
  const privateTarget = await localServer(() => {
    privateRequests += 1;
  });
  const source = await localServer((_request, response) => {
    response.writeHead(302, { location: privateTarget.loopbackUrl });
    response.end();
  });
  try {
    await assert.rejects(
      upstreamText(source.url, { retries: 0 }),
      /public destination/,
    );
    assert.equal(privateRequests, 0);
  } finally {
    await closeServer(source.server);
    await closeServer(privateTarget.server);
  }
});

test('a later redirect hop to a private destination is refused', async () => {
  let privateRequests = 0;
  const privateTarget = await localServer(() => {
    privateRequests += 1;
  });
  const relay = await localServer((_request, response) => {
    response.writeHead(302, { location: privateTarget.loopbackUrl });
    response.end();
  }, 'relay.test');
  const source = await localServer((_request, response) => {
    response.writeHead(302, { location: relay.url });
    response.end();
  });
  try {
    await assert.rejects(
      upstreamText(source.url, { retries: 0 }),
      /public destination/,
    );
    assert.equal(privateRequests, 0);
  } finally {
    await closeServer(source.server);
    await closeServer(relay.server);
    await closeServer(privateTarget.server);
  }
});

test('a redirect to a non-HTTP protocol is refused', async () => {
  const source = await localServer((_request, response) => {
    response.writeHead(302, { location: 'file:///C:/Windows/win.ini' });
    response.end();
  });
  try {
    await assert.rejects(
      upstreamText(source.url, { retries: 0 }),
      /HTTP\(S\)/,
    );
  } finally {
    await closeServer(source.server);
  }
});

test('cross-origin redirects do not forward origin-sensitive headers', async () => {
  let redirectedHeaders;
  const target = await localServer((request, response) => {
    redirectedHeaders = request.headers;
    response.end('cdn response');
  }, 'cdn.test');
  const source = await localServer((_request, response) => {
    response.writeHead(302, { location: target.url });
    response.end();
  }, 'provider.test');
  try {
    const result = await upstreamText(source.url, {
      headers: {
        Accept: 'text/html',
        Authorization: 'Bearer secret',
        Cookie: 'session=secret',
        Cookie2: 'session=secret',
        Host: 'provider.test',
        Origin: 'http://provider.test',
        'Proxy-Authorization': 'Basic secret',
        Referer: 'http://provider.test/private?token=secret',
        'X-Provider-Custom': 'preserved',
      },
      retries: 0,
    });
    assert.equal(result.body, 'cdn response');
    assert.ok(redirectedHeaders);
    for (const header of [
      'authorization',
      'cookie',
      'cookie2',
      'origin',
      'proxy-authorization',
      'referer',
    ]) {
      assert.equal(redirectedHeaders[header], undefined, `${header} must not cross origins`);
    }
    assert.equal(redirectedHeaders.host, new URL(target.url).host);
    assert.equal(redirectedHeaders.accept, 'text/html');
    assert.equal(redirectedHeaders['x-provider-custom'], 'preserved');
  } finally {
    await closeServer(source.server);
    await closeServer(target.server);
  }
});

test('same-origin redirects preserve caller headers', async () => {
  let redirectedHeaders;
  const source = await localServer((request, response) => {
    if (request.url === '/final') {
      redirectedHeaders = request.headers;
      response.end('ok');
      return;
    }
    response.writeHead(302, { location: '/final' });
    response.end();
  });
  try {
    const result = await upstreamText(source.url, {
      headers: {
        Authorization: 'Bearer secret',
        Cookie: 'session=secret',
        Origin: 'http://provider.test',
        'Proxy-Authorization': 'Basic secret',
        Referer: 'http://provider.test/search',
      },
      retries: 0,
    });
    assert.equal(result.body, 'ok');
    assert.ok(redirectedHeaders);
    assert.equal(redirectedHeaders.authorization, 'Bearer secret');
    assert.equal(redirectedHeaders.cookie, 'session=secret');
    assert.equal(redirectedHeaders.origin, 'http://provider.test');
    assert.equal(redirectedHeaders['proxy-authorization'], 'Basic secret');
    assert.equal(redirectedHeaders.referer, 'http://provider.test/search');
  } finally {
    await closeServer(source.server);
  }
});
