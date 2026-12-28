import assert from 'node:assert/strict';
import test from 'node:test';
import { rejectNonLoopback } from '../lib/server/loopback.ts';

function request(headers = {}) {
  return new Request('http://127.0.0.1:4317/api/status', {
    headers: { host: '127.0.0.1:4317', ...headers },
  });
}

test('the embedded renderer can call its loopback API', () => {
  assert.equal(rejectNonLoopback(request({ origin: 'http://127.0.0.1:4317' })), null);
  assert.equal(rejectNonLoopback(request()), null);
  assert.equal(
    rejectNonLoopback(new Request('http://localhost:4317/api/status', { headers: { host: 'localhost:4317' } })),
    null,
  );
});

test('a non-loopback Host is rejected for DNS rebinding defense', () => {
  for (const host of ['example.test', '127.0.0.1@example.test', '192.0.2.10:4317']) {
    const response = rejectNonLoopback(request({ host }));
    assert.equal(response?.status, 403);
  }
});

test('foreign origins and cross-site browser requests are rejected', () => {
  assert.equal(rejectNonLoopback(request({ origin: 'https://example.test' }))?.status, 403);
  assert.equal(rejectNonLoopback(request({ 'sec-fetch-site': 'cross-site' }))?.status, 403);
  assert.equal(rejectNonLoopback(request({ origin: 'null' }))?.status, 403);
});

test('same-origin fetch metadata remains allowed', () => {
  assert.equal(rejectNonLoopback(request({ 'sec-fetch-site': 'same-origin' })), null);
});
