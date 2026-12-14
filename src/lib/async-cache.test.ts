import test from 'node:test';
import assert from 'node:assert/strict';
import { createAsyncCache } from './async-cache';

test('coalesces loads, expires the result and ignores an older load after invalidation', async () => {
  let now = 0;
  const cache = createAsyncCache<number>(30, () => now);
  let finish!: (value: number) => void;
  const first = cache.get(() => new Promise(resolve => { finish = resolve; }));
  assert.equal(cache.get(async () => 2), first);
  await Promise.resolve();
  cache.clear();
  assert.equal(await cache.get(async () => 2), 2);
  finish(1);
  assert.equal(await first, 1);
  assert.equal(await cache.get(async () => 3), 2);
  now += 31;
  assert.equal(await cache.get(async () => 3), 3);
});

test('a failed refresh can be retried', async () => {
  const cache = createAsyncCache<number>(30);
  await assert.rejects(cache.get(async () => { throw new Error('transient failure'); }), /transient failure/);
  assert.equal(await cache.get(async () => 2), 2);
});
