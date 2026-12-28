import assert from 'node:assert/strict';
import test from 'node:test';
import { clearAllLocalData } from '../lib/store.ts';

const keys = ['reelhouse.list', 'reelhouse.shelf', 'reelhouse.progress', 'reelhouse.journal', 'reelhouse.prefs'];

function memoryStorage(values) {
  const data = new Map(values.map((key) => [key, `value-for-${key}`]));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function mockWindow(t, electron) {
  const localStorage = memoryStorage(keys);
  const shared = memoryStorage(keys);
  const events = [];
  globalThis.window = {
    localStorage,
    ...(electron ? {
      reelhouseStore: {
        getItem: shared.getItem,
        setItem: shared.setItem,
        migrate: shared.setItem,
        removeItem: shared.removeItem,
      },
    } : {}),
    dispatchEvent: (event) => { events.push(event.type); },
  };
  t.after(() => { delete globalThis.window; });
  return { localStorage, shared, events };
}

for (const electron of [false, true]) {
  test(`clearing local data removes every key (${electron ? 'Electron' : 'browser'})`, (t) => {
    const { localStorage, shared, events } = mockWindow(t, electron);
    clearAllLocalData();
    for (const key of keys) {
      assert.equal(localStorage.getItem(key), null);
      if (electron) assert.equal(shared.getItem(key), null);
    }
    for (const event of ['list', 'shelf', 'progress', 'journal', 'prefs']) {
      assert.equal(events.includes(`reelhouse:${event}`), true);
    }
  });
}
