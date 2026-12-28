import test from 'node:test';
import assert from 'node:assert/strict';
import { probePool } from '../lib/server/probe-pool.ts';

test('a stalled provider cannot starve a working server', async () => {
  const stalled = new Promise(() => {});
  const results = await probePool([stalled, Promise.resolve(['fast'])],
    async () => ({ alive: true }), 2, 500, 10);
  assert.deepEqual(results, [{ entry: 'fast', probe: { alive: true } }]);
});

test('checks stay bounded and continue after failed checks and lookups', async () => {
  let active = 0;
  let peak = 0;
  const results = await probePool([Promise.reject(new Error()), Promise.resolve([1, 2, 3, 4])],
    async (id) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      if (id === 1) throw new Error();
      return { alive: id === 4 };
    }, 2, 500, 20);
  assert.equal(peak, 2);
  assert.deepEqual(results.map(r => r.entry), [2, 3, 4]);
});

test('late checks cannot mutate results after the deadline', async () => {
  const late = Promise.withResolvers();
  const results = await probePool([Promise.resolve([1, 2])],
    async id => id === 1 ? { alive: false } : late.promise, 2, 20, 10);
  late.resolve({ alive: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(results, [{ entry: 1, probe: { alive: false } }]);
});
