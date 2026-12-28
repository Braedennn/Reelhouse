import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, new URL('../', import.meta.url)).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  androidSourceScore,
  hlsAudioTracks,
  isEnglishAudio,
  isForeignAudio,
  mapAndroidProbes,
  probeAndroidSource,
} = await import('../lib/android/source-probe.ts');

function text(body, url = 'https://cdn.example/master.m3u8', status = 200) {
  return { status, headers: {}, body, bytes: new TextEncoder().encode(body), url };
}

function media(url = 'https://cdn.example/segment.ts') {
  const bytes = new Uint8Array(189).fill(0x47);
  return { status: 206, headers: {}, body: '', bytes, url };
}

function candidate(overrides = {}) {
  return {
    url: 'https://cdn.example/master.m3u8',
    kind: 'hls',
    quality: '1080p',
    ...overrides,
  };
}

test('HLS audio inspection recognizes ISO-639 English and foreign renditions', () => {
  const tracks = hlsAudioTracks(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Hindi 5.1",LANGUAGE="hin",CHANNELS="6",URI="hindi.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English 5.1",LANGUAGE="eng",CHANNELS="6",URI="english.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,NAME="Hindi subtitles",LANGUAGE="hi",URI="subs.m3u8"`);
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].channels, '6');
  assert.equal(isForeignAudio(tracks[0].language, tracks[0].label), true);
  assert.equal(isEnglishAudio(tracks[1].language, tracks[1].label), true);
  assert.equal(isForeignAudio('und', 'Audio'), false);
  assert.equal(isEnglishAudio('hi', 'English'), false, 'a label cannot override an explicit Hindi code');
  assert.equal(isForeignAudio('hi', 'English'), true);
});

test('a foreign-only HLS master is rejected before downloading media', async () => {
  let peeks = 0;
  const probe = await probeAndroidSource(candidate(), {
    get: async () => text(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Hindi",LANGUAGE="hi",URI="hindi.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080
1080.m3u8`),
    peek: async () => { peeks += 1; return media(); },
  });
  assert.equal(probe.foreignOnly, true);
  assert.equal(probe.hasEnglish, false);
  assert.equal(probe.alive, false);
  assert.match(probe.note, /No English audio/);
  assert.equal(peeks, 0);
});

test('actual foreign playlist metadata overrides a misleading English provider label', async () => {
  const probe = await probeAndroidSource(candidate({
    audioTracks: [{ id: 'provider-en', label: 'English', language: 'en' }],
  }), {
    get: async () => text(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,NAME="Spanish",LANGUAGE="es",URI="spanish.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080
1080.m3u8`),
    peek: async () => media(),
  });
  assert.equal(probe.foreignOnly, true);
  assert.equal(probe.hasEnglish, false);
});

test('mixed Hindi and English HLS remains eligible and measures media throughput', async () => {
  const probe = await probeAndroidSource(candidate(), {
    get: async (url) => url.endsWith('/1080.m3u8')
      ? text('#EXTM3U\n#EXTINF:6,\nsegment.ts', url)
      : text(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,NAME="Hindi",LANGUAGE="hin",URI="hindi.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,NAME="English",LANGUAGE="eng",URI="english.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080
1080.m3u8`),
    peek: async () => media(),
  });
  assert.equal(probe.foreignOnly, false);
  assert.equal(probe.hasEnglish, true);
  assert.equal(probe.alive, true);
  assert.ok(probe.throughputBps > 0);
});

test('untagged progressive media retains declared English and measures a real payload', async () => {
  const bytes = new Uint8Array(1024);
  bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
  const probe = await probeAndroidSource(candidate({
    url: 'https://cdn.example/movie.mkv',
    kind: 'mp4',
    audioTracks: [{ id: 'provider-en', label: 'English', language: 'en' }],
  }), {
    get: async () => { throw new Error('not used'); },
    peek: async (url) => ({ status: 206, headers: {}, body: '', bytes, url }),
  });
  assert.equal(probe.hasEnglish, true);
  assert.equal(probe.alive, true);
  assert.ok(probe.throughputBps > 0);
});

test('source discovery returns on deadline even when a media request never finishes', async () => {
  const started = Date.now();
  const results = await mapAndroidProbes(
    [candidate()],
    1,
    started + 25,
    async () => new Promise(() => {}),
  );
  assert.equal(results.length, 1);
  assert.equal(results[0], undefined);
  assert.ok(Date.now() - started < 500, 'a stuck upstream must not hold the Finding sources screen');
});

test('source ranking favors the fastest English server over slower and unknown-language servers', () => {
  const fast = candidate();
  const slow = candidate({ url: 'https://slow.example/master.m3u8' });
  const unknown = candidate({ url: 'https://unknown.example/movie.mp4', kind: 'mp4' });
  const english = { audioTracks: [{ id: 'en', label: 'English', language: 'en' }], hasEnglish: true, foreignOnly: false, alive: true, latencyMs: 200 };
  const fastScore = androidSourceScore(fast, { ...english, throughputBps: 24_000_000 });
  const slowScore = androidSourceScore(slow, { ...english, throughputBps: 2_000_000 });
  const unknownScore = androidSourceScore(unknown, {
    audioTracks: [], hasEnglish: false, foreignOnly: false, alive: true, latencyMs: 200, throughputBps: 80_000_000,
  });
  assert.ok(fastScore > slowScore);
  assert.ok(slowScore > unknownScore);
});

test('English selection uses actual file order and prefers the main mix', async () => {
  const { englishIndex, foreignOnly } = await import('../lib/audio-language.ts');
  const tracks = ['hin', 'tam', 'tel', 'eng'].map(language => ({ language }));
  assert.equal(englishIndex(tracks), 3);
  assert.equal(englishIndex([{ language: 'en', label: 'Audio Description' }, { language: 'en-US' }]), 1);
  assert.equal(englishIndex([{ language: 'und', label: 'English 5.1' }]), 0);
  assert.equal(englishIndex([{ language: 'fra', label: 'English' }]), -1);
  assert.equal(foreignOnly(tracks), false);
  assert.equal(foreignOnly([{ language: 'fra' }]), true);
  assert.equal(foreignOnly([{ language: 'und' }]), false);
  assert.equal(foreignOnly([]), false);
});

test('English beats the default HLS dub and captions do not count as audio', async () => {
  const { englishIndex } = await import('../lib/audio-language.ts');
  const tracks = hlsAudioTracks([
    '#EXT-X-MEDIA:TYPE=SUBTITLES,LANGUAGE="en",NAME="English"',
    '#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="fr",NAME="French",DEFAULT=YES',
    '#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="eng",NAME="English",DEFAULT=NO',
  ].join('\n'));
  assert.equal(englishIndex(tracks), 1);
});
