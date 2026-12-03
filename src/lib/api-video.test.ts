import test from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, setAuthToken } from './api.ts';

test('video multipart upload includes CSRF and auth headers without overriding multipart boundary', async () => {
  const original = globalThis.fetch;
  setAuthToken('test-session');
  globalThis.fetch = async (_url, options) => {
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('X-Requested-With'), 'portal');
    assert.equal(headers.get('Authorization'), 'Bearer test-session');
    assert.equal(headers.has('Content-Type'), false);
    assert.equal(options?.credentials, 'include');
    assert.ok(options?.body instanceof FormData);
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };
  try {
    const body = new FormData();
    body.append('video', new Blob(['video'], { type: 'video/mp4' }), 'worker.mp4');
    await apiFetch('/api/workers/test/video', { method: 'POST', body });
  } finally { globalThis.fetch = original; setAuthToken(null); }
});

test('video removal accepts an empty 204 response and sends the security header', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    assert.equal(new Headers(options?.headers).get('X-Requested-With'), 'portal');
    assert.equal(options?.method, 'DELETE');
    return new Response(null, { status: 204 });
  };
  try { await apiFetch('/api/workers/test/video', { method: 'DELETE' }); }
  finally { globalThis.fetch = original; }
});
