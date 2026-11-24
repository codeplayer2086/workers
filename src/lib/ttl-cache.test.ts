import test from 'node:test';
import assert from 'node:assert/strict';
import { TtlCache } from './ttl-cache';

test('TtlCache stores values until expiration and returns undefined after TTL', () => {
  const cache = new TtlCache<string>({ ttlMs: 1000, maxEntries: 10 });
  cache.set('k1', 'v1', undefined, 100);
  assert.equal(cache.get('k1', 500), 'v1');
  assert.equal(cache.get('k1', 1099), 'v1');
  assert.equal(cache.get('k1', 1100), undefined);
  assert.equal(cache.size, 0);
});

test('TtlCache evicts oldest entry when maxEntries is exceeded', () => {
  const cache = new TtlCache<number>({ ttlMs: 5000, maxEntries: 2 });
  cache.set('a', 1, undefined, 0);
  cache.set('b', 2, undefined, 1);
  cache.set('c', 3, undefined, 2);

  assert.equal(cache.get('a', 3), undefined);
  assert.equal(cache.get('b', 3), 2);
  assert.equal(cache.get('c', 3), 3);
  assert.equal(cache.size, 2);
});

test('TtlCache delete and clear remove cached keys immediately', () => {
  const cache = new TtlCache<string>({ ttlMs: 5000 });
  cache.set('u1', 'active', undefined, 0);
  cache.set('u2', 'active', undefined, 0);

  cache.delete('u1');
  assert.equal(cache.get('u1', 10), undefined);
  assert.equal(cache.get('u2', 10), 'active');

  cache.clear();
  assert.equal(cache.get('u2', 10), undefined);
  assert.equal(cache.size, 0);
});
