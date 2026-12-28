import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { hardenSession, isFrameFromOrigin } = require('../electron/security.cjs');
const { registerSharedStore, STORE_CHANNEL } = require('../electron/shared-store.cjs');

test('only the exact app origin is trusted', () => {
  const origin = 'http://127.0.0.1:4317';
  assert.equal(isFrameFromOrigin({ url: `${origin}/settings` }, origin), true);
  assert.equal(isFrameFromOrigin({ url: 'http://127.0.0.1.evil.test/' }, origin), false);
  assert.equal(isFrameFromOrigin({ url: 'http://127.0.0.1:4318/' }, origin), false);
  assert.equal(isFrameFromOrigin(null, origin), false);
});

test('browser permissions deny requests and checks by default', () => {
  const calls = [];
  hardenSession({
    setPermissionRequestHandler: (handler) => calls.push(['request', handler]),
    setPermissionCheckHandler: (handler) => calls.push(['check', handler]),
  });
  assert.equal(calls.length, 2);
  let granted;
  calls[0][1](null, 'camera', (value) => { granted = value; });
  assert.equal(granted, false);
  assert.equal(calls[1][1](), false);
});

test('shared storage IPC refuses an unauthorized frame', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reelhouse-ipc-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const listeners = new Map();
  const ipcMain = { on: (channel, listener) => listeners.set(channel, listener) };
  const origin = 'http://127.0.0.1:4317';
  registerSharedStore(ipcMain, directory, (event) => isFrameFromOrigin(event.senderFrame, origin));

  const event = { senderFrame: { url: 'https://example.test/' }, returnValue: null };
  listeners.get(STORE_CHANNEL)(event, { operation: 'set', key: 'reelhouse.list', value: '[]' });
  assert.deepEqual(event.returnValue, { ok: false });
  assert.equal(fs.existsSync(path.join(directory, 'Reelhouse', 'storage')), false);
});

test('fullscreen is allowed only for the main frame on the active local app port', () => {
  const origin = 'http://127.0.0.1:49527';
  const contents = { mainFrame: { url: origin + '/watch/movie/tt18270542' } };
  let request, check;
  hardenSession({
    setPermissionRequestHandler: handler => { request = handler; },
    setPermissionCheckHandler: handler => { check = handler; },
  }, origin);
  for (const [permission, url, isMainFrame, expected] of [
    ['fullscreen', origin, true, true],
    ['fullscreen', origin, false, false],
    ['fullscreen', 'http://127.0.0.1:4317', true, false],
    ['fullscreen', 'https://example.org', true, false],
    ['media', origin, true, false],
    ['geolocation', origin, true, false],
  ]) {
    const details = { requestingUrl: url + '/watch/movie/example', isMainFrame };
    let granted;
    request(contents, permission, value => { granted = value; }, details);
    assert.equal(granted, expected);
    assert.equal(check(contents, permission, url, details), expected);
  }
});
