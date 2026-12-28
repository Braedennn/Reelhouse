import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createSharedStore } = require('../electron/shared-store.cjs');
const backendPath = fileURLToPath(new URL('../electron/shared-store.cjs', import.meta.url));

function temporaryStore(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reelhouse-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return createSharedStore(directory);
}

test('separate clients roundtrip values through the same backend', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reelhouse-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const desktop = createSharedStore(directory);
  const television = createSharedStore(directory);

  assert.equal(desktop.getItem('reelhouse.prefs'), null);
  assert.equal(desktop.setItem('reelhouse.prefs', '{"volume":0.4}'), true);
  assert.equal(television.getItem('reelhouse.prefs'), '{"volume":0.4}');
  assert.equal(television.setItem('reelhouse.prefs', '{"volume":0.8}'), true);
  assert.equal(desktop.getItem('reelhouse.prefs'), '{"volume":0.8}');
});

test('keys remain isolated and deletion only removes the requested value', (t) => {
  const store = temporaryStore(t);
  store.setItem('reelhouse.list', '["movie:one"]');
  store.setItem('reelhouse.shelf', '{"movie:one":"watching"}');

  store.setItem('reelhouse.list', '["movie:two"]');
  assert.equal(store.getItem('reelhouse.shelf'), '{"movie:one":"watching"}');
  assert.equal(store.removeItem('reelhouse.list'), true);
  assert.equal(store.getItem('reelhouse.list'), null);
  assert.equal(store.getItem('reelhouse.shelf'), '{"movie:one":"watching"}');
  assert.equal(store.removeItem('reelhouse.list'), false);
});

test('migration never replaces an existing shared value', (t) => {
  const store = temporaryStore(t);
  assert.equal(store.migrate('reelhouse.journal', '["first"]'), true);
  assert.equal(store.migrate('reelhouse.journal', '["second"]'), false);
  assert.equal(store.getItem('reelhouse.journal'), '["first"]');

  store.setItem('reelhouse.progress', '{"new":true}');
  assert.equal(store.migrate('reelhouse.progress', '{"old":true}'), false);
  assert.equal(store.getItem('reelhouse.progress'), '{"new":true}');
});

test('backend rejects malformed keys and values', (t) => {
  const store = temporaryStore(t);
  assert.throws(() => store.getItem('../outside'), /Invalid Reelhouse storage key/);
  assert.throws(() => store.getItem(''), /Invalid Reelhouse storage key/);
  assert.throws(() => store.setItem('reelhouse.list', null), /Invalid Reelhouse storage value/);
  assert.throws(() => store.migrate(null, '[]'), /Invalid Reelhouse storage key/);
});

const workerSource = `
  const { createSharedStore } = require(process.argv[1]);
  const store = createSharedStore(process.argv[2]);
  const worker = process.argv[3];
  for (let index = 0; index < 24; index += 1) {
    const value = JSON.stringify({ worker, index, payload: 'x'.repeat(16384) });
    store.setItem('reelhouse.progress', value);
    store.setItem('reelhouse.worker-' + worker, value);
  }
`;

function runWorker(directory, worker) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', workerSource, backendPath, directory, String(worker)], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`store worker ${worker} exited with ${code}: ${stderr}`));
    });
  });
}

test('concurrent atomic writes always expose one complete JSON value', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reelhouse-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const reader = createSharedStore(directory);
  let readFailure;
  const monitor = setInterval(() => {
    try {
      const raw = reader.getItem('reelhouse.progress');
      if (raw === null) return;
      const value = JSON.parse(raw);
      assert.match(value.worker, /^[0-3]$/);
      assert.equal(value.payload.length, 16384);
    } catch (error) {
      readFailure = error;
    }
  }, 1);

  try {
    await Promise.all([0, 1, 2, 3].map((worker) => runWorker(directory, worker)));
  } finally {
    clearInterval(monitor);
  }
  if (readFailure) throw readFailure;

  const shared = JSON.parse(reader.getItem('reelhouse.progress'));
  assert.match(shared.worker, /^[0-3]$/);
  assert.equal(shared.payload.length, 16384);
  for (let worker = 0; worker < 4; worker += 1) {
    const value = JSON.parse(reader.getItem(`reelhouse.worker-${worker}`));
    assert.equal(value.worker, String(worker));
    assert.equal(value.index, 23);
  }
});
