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

const { vidlinkCandidates } = await import('../lib/vidlink.ts');

const movieQuery = { kind: 'movie', id: 'tt22084616', preferredQuality: 'auto' };
const qualities = {
  2160: { type: 'mp4', url: 'https://cdn.example/movie-2160.mp4?sign=4k', size: '3936035901' },
  360: { type: 'mp4', url: 'https://cdn.example/movie-360.mp4?sign=360', size: '256589673' },
  1080: { type: 'mp4', url: 'https://cdn.example/movie-1080.mp4?sign=1080', size: '1473204930' },
  720: { type: 'mp4', url: 'https://cdn.example/movie-720.mp4?sign=720', size: '800000000' },
};
const captions = [
  { language: 'English', type: 'srt', url: 'https://subs.example/en.srt' },
  { language: 'Spanish', type: 'srt', url: 'https://subs.example/es.srt' },
  { language: 'Portuguese', type: 'srt', url: 'https://subs.example/pt.srt' },
];

function transport(stream = { qualities, captions }, tmdbId = 969681) {
  const requested = [];
  return {
    requested,
    get: async (url, options) => {
      requested.push({ url, options });
      if (url.startsWith('https://v3-cinemeta.strem.io/meta/')) {
        return { status: 200, body: JSON.stringify({ meta: { moviedb_id: tmdbId } }) };
      }
      if (url.startsWith('https://enc-dec.app/api/enc-vidlink')) {
        return { status: 200, body: JSON.stringify({ status: 200, result: 'encrypted/id' }) };
      }
      if (url.startsWith('https://vidlink.pro/api/b/')) {
        return { status: 200, body: JSON.stringify({ stream }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  };
}

test('Vidlink resolves TMDB through Cinemeta and keeps progressive CDN headers isolated', async () => {
  const source = transport();
  const sources = await vidlinkCandidates(movieQuery, source.get);

  assert.equal(sources.length, 4);
  assert.equal(sources[0].quality, '1080p');
  assert.equal(sources[0].sizeBytes, 1473204930);
  assert.equal(sources[0].kind, 'mp4');
  assert.match(sources[0].headers['user-agent'], /^com\.community\.oneroom\//);
  assert.equal(sources[0].headers.origin, undefined);
  assert.equal(sources[0].referer, undefined);
  assert.deepEqual(sources[0].subtitles.map((track) => track.language), ['en', 'es', 'pt']);
  assert.equal(source.requested[0].url, 'https://v3-cinemeta.strem.io/meta/movie/tt22084616.json');
  assert.equal(source.requested[1].url, 'https://enc-dec.app/api/enc-vidlink?text=969681');
  assert.equal(
    source.requested[2].url,
    'https://vidlink.pro/api/b/movie/encrypted%2Fid',
  );
  assert.equal(source.requested[2].options.headers['X-Playback-Environment'], 'standard');
  assert.equal(source.requested[2].options.headers.Origin, 'https://vidlink.pro');
});

test('Vidlink explicit 2160p selection puts the 4K file first', async () => {
  const source = transport();
  const sources = await vidlinkCandidates({ ...movieQuery, preferredQuality: '2160p' }, source.get);
  assert.equal(sources[0].quality, '2160p');
  assert.equal(sources[0].sizeBytes, 3936035901);
});

test('Vidlink supports HLS playlists and their declared request headers', async () => {
  const declaredHeaders = encodeURIComponent(JSON.stringify({
    Origin: 'https://media.example',
    Referer: 'https://media.example/',
  }));
  const source = transport({
    playlist: `https://cdn.example/master.m3u8?headers=${declaredHeaders}`,
    qualities,
    captions,
  });
  const sources = await vidlinkCandidates(movieQuery, source.get);
  assert.equal(sources[0].kind, 'hls');
  assert.equal(sources[0].quality, 'auto');
  assert.equal(sources[0].headers.origin, 'https://media.example');
  assert.equal(sources[0].referer, 'https://media.example/');
});

test('Vidlink TV requests include validated season and episode numbers', async () => {
  const source = transport();
  const sources = await vidlinkCandidates(
    { kind: 'tv', id: 'tt0903747', season: 1, episode: 2 },
    source.get,
  );
  assert.equal(sources.length, 4);
  assert.equal(source.requested[0].url, 'https://v3-cinemeta.strem.io/meta/series/tt0903747.json');
  assert.equal(source.requested[2].url, 'https://vidlink.pro/api/b/tv/encrypted%2Fid/1/2');
  assert.deepEqual(await vidlinkCandidates({ kind: 'tv', id: 'tt0903747' }, source.get), []);
});

test('Vidlink rejects malformed responses and accepts a missing title as no sources', async () => {
  const missing = transport({ qualities }, null);
  assert.deepEqual(await vidlinkCandidates(movieQuery, missing.get), []);
  await assert.rejects(
    vidlinkCandidates(movieQuery, async () => ({ status: 503, body: '' })),
    /HTTP 503/,
  );
  await assert.rejects(
    vidlinkCandidates(movieQuery, async () => ({ status: 200, body: 'not json' })),
    /invalid JSON/,
  );
});
