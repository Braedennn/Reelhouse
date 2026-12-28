import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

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

const { plavioCandidates, plavioUrls } = await import('../lib/plavio.ts');

const movieQuery = { kind: 'movie', id: 'tt1375666', title: 'Inception', year: 2010 };
const episodeQuery = {
  kind: 'tv',
  id: 'tt0903747',
  title: 'Breaking Bad',
  year: 2008,
  season: 1,
  episode: 2,
};

function transport(streams, subtitles = [{ url: 'https://subs.example/en.srt', lang: 'en' }]) {
  const requested = [];
  return {
    requested,
    get: async (url) => {
      requested.push(url);
      return {
        status: 200,
        body: JSON.stringify(url.includes('/stream/') ? { streams } : { subtitles }),
      };
    },
  };
}

test('movie and episode requests use PlavioHD IMDb resource paths', async () => {
  assert.deepEqual(plavioUrls(movieQuery), {
    stream: 'https://hd.plavio.site/stream/movie/tt1375666.json',
    subtitles: 'https://subs.plavio.site/subtitles/movie/tt1375666.json',
  });
  assert.deepEqual(plavioUrls(episodeQuery), {
    stream: 'https://hd.plavio.site/stream/series/tt0903747:1:2.json',
    subtitles: 'https://subs.plavio.site/subtitles/series/tt0903747:1:2.json',
  });
  assert.equal(plavioUrls({ ...movieQuery, id: 'ia:example' }), null);
  assert.equal(plavioUrls({ ...episodeQuery, season: 0 }), null);
  assert.equal(plavioUrls({ ...episodeQuery, episode: undefined }), null);
});

test('source mapping retains quality, labels, sizes, headers and subtitles', async () => {
  const source = transport([
    {
      name: 'Inception 2010 MoviesHunt 4K',
      title: '4K · Hindi, English · 4.9 GB',
      url: 'https://hd.plavio.site/config/extract/?index=1',
      behaviorHints: {
        proxyHeaders: {
          request: {
            'User-Agent': 'Provider Agent',
            Referer: 'https://media.example/player',
            Origin: 'https://media.example',
            'X-MB-Token': 'signed-token',
            Cookie: 'do-not-forward',
            Host: 'do-not-forward',
          },
        },
      },
    },
    {
      name: 'Inception 2010 Dexter 2160p',
      url: 'https://cdn.example/3840x2160/index.m3u8',
    },
    {
      name: 'Inception 2010 Low 480p',
      url: 'https://cdn.example/movie.mp4',
      behaviorHints: { videoSize: 123456 },
    },
  ]);

  const sources = await plavioCandidates({ ...movieQuery, preferredQuality: '2160p' }, source.get);
  assert.equal(sources.length, 3);
  assert.equal(sources[0].quality, '2160p');
  assert.equal(sources[0].label, 'MoviesHunt');
  assert.equal(sources[0].kind, 'mp4');
  assert.equal(sources[0].sizeBytes, Math.round(4.9 * 1024 ** 3));
  assert.equal(sources[0].referer, 'https://media.example/player');
  assert.deepEqual(sources[0].headers, {
    'user-agent': 'Provider Agent',
    origin: 'https://media.example',
    'x-mb-token': 'signed-token',
  });
  assert.equal(sources[0].subtitles[0].language, 'en');
  assert.equal(sources[0].subtitles[0].label, 'EN');
  assert.equal(sources[1].kind, 'hls');
  assert.equal(sources[1].label, 'Dexter');
  assert.equal(sources[2].sizeBytes, 123456);
  assert.equal(source.requested.length, 2);
});

test('Auto retains late adaptive English streams instead of filling the pool with 4K files', async () => {
  const foreign4K = Array.from({ length: 40 }, (_, index) => ({
    name: `Inception 2010 Hindi 2160p ${index}`,
    title: '4K · Hindi, Tamil, Telugu · 82 GB',
    url: `https://cdn.example/foreign-${index}.mp4`,
  }));
  const adaptive = {
    name: 'Inception 2010 Cinejoy 1080p',
    title: 'English',
    url: 'https://cdn.example/english/master.m3u8',
  };
  const progressive = {
    name: 'Inception 2010 Small 1080p',
    title: 'English · 2.4 GB',
    url: 'https://cdn.example/english-1080.mp4',
  };
  const english4K = {
    name: 'Inception 2010 English 2160p',
    title: 'English · 88 GB',
    url: 'https://cdn.example/english-2160.mp4',
  };
  const source = transport([...foreign4K, english4K, progressive, adaptive]);

  const automatic = await plavioCandidates(movieQuery, source.get);
  assert.equal(automatic[0].url, adaptive.url);
  assert.equal(automatic[0].kind, 'hls');
  assert.equal(automatic[1].url, progressive.url);
  assert.equal(automatic.some((entry) => entry.url.includes('foreign-')), false);

  const explicit4K = await plavioCandidates(
    { ...movieQuery, preferredQuality: '2160p' },
    source.get,
  );
  assert.equal(explicit4K[0].url, english4K.url);
});

test('confirmed foreign-only rows are excluded even without an English-labelled alternative', async () => {
  const source = transport([
    {
      name: 'Inception 2010 Hindi 1080p',
      title: '1080p · Hindi · 2 GB',
      url: 'https://cdn.example/hindi.mp4',
    },
    {
      name: 'Inception 2010 Untagged 1080p',
      title: '1080p',
      url: 'https://cdn.example/unknown.mp4',
    },
  ]);
  const sources = await plavioCandidates(movieQuery, source.get);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'https://cdn.example/unknown.mp4');
  assert.deepEqual(sources[0].audioTracks, []);
});

test('unsupported, unsafe, duplicate and not-web-ready rows are omitted', async () => {
  const source = transport([
    { name: 'DASH', url: 'https://cdn.example/manifest.mpd' },
    { name: 'HTTP', url: 'http://cdn.example/movie.mp4' },
    { name: 'Torrent', url: 'magnet:?xt=urn:example' },
    { name: 'No URL', ytId: 'abc' },
    { name: 'Blocked', url: 'https://cdn.example/blocked.mp4', behaviorHints: { notWebReady: true } },
    { name: 'One', url: 'https://cdn.example/movie.mp4' },
    { name: 'Duplicate', url: 'https://cdn.example/movie.mp4' },
  ]);
  const sources = await plavioCandidates(movieQuery, source.get);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].label, 'One');
});

test('subtitle outages and malformed subtitle JSON do not remove sources', async () => {
  const sources = await plavioCandidates(movieQuery, async (url) => {
    if (url.includes('/subtitles/')) throw new Error('subtitle host offline');
    return { status: 200, body: JSON.stringify({ streams: [{ name: 'Source 1080p', url: 'https://cdn.example/movie.mp4' }] }) };
  });
  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0].subtitles, []);
});

test('provider HTTP and JSON failures are reported to the resolver', async () => {
  await assert.rejects(
    plavioCandidates(movieQuery, async () => ({ status: 503, body: '' })),
    /HTTP 503/,
  );
  await assert.rejects(
    plavioCandidates(movieQuery, async (url) => ({
      status: 200,
      body: url.includes('/stream/') ? 'not json' : '{"subtitles":[]}',
    })),
    /invalid JSON/,
  );
  assert.deepEqual(
    await plavioCandidates(movieQuery, async () => ({ status: 404, body: '' })),
    [],
  );
});
