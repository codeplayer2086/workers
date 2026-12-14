import assert from 'node:assert/strict';
import test from 'node:test';
import { apiFetch, clearApiCache, getCachedApiResponse, setAuthToken } from './api';

test('worker and Cash Flow writes invalidate dependent GETs without discarding independent data', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json(++calls));
  try {
    assert.equal(await apiFetch('/api/worker-workspace?tab=all'), 1);
    assert.equal(await apiFetch('/api/cash-flow/summary'), 2);
    await apiFetch('/api/workers/test', { method: 'PUT' });
    assert.equal(getCachedApiResponse('/api/worker-workspace?tab=all'), undefined);
    assert.equal(await apiFetch('/api/cash-flow/summary'), 2);
    await apiFetch('/api/cash-flow', { method: 'POST' });
    assert.equal(getCachedApiResponse('/api/cash-flow/summary'), undefined);
  } finally {
    clearApiCache();
  }
});

test('an earlier session cannot repopulate the cache after logout or overwrite a refresh', async t => {
  let finish!: (response: Response) => void;
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => { finish = resolve; }));
  try {
    setAuthToken('session-one');
    const pending = apiFetch('/api/workers');
    setAuthToken(null);
    finish(Response.json('from the old session'));
    assert.equal(await pending, 'from the old session');
    setAuthToken('session-one');
    assert.equal(getCachedApiResponse('/api/workers'), undefined);
  } finally {
    setAuthToken(null);
  }
});
