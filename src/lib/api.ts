import { TtlCache } from './ttl-cache';

let memoryToken: string | null = null;
const GET_CACHE_TTL_MS = 20_000;
const getResponseCache = new TtlCache<unknown>({
  ttlMs: GET_CACHE_TTL_MS,
  maxEntries: 120,
});
const inflightGetRequests = new Map<string, Promise<unknown>>();

export function clearApiCache(): void {
  getResponseCache.clear();
  inflightGetRequests.clear();
}

export function setAuthToken(token: string | null): void {
  if (memoryToken !== token) {
    clearApiCache();
  }
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function executeFetch<T>(url: string, options: RequestInit): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'portal');
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text();

  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const errObj = parsed as { error?: string } | null;
    const message =
      errObj?.error ||
      (contentType.includes('text/html') || rawText.trimStart().startsWith('<')
        ? `Server returned an HTML error page (${res.status}) instead of JSON.`
        : `Request failed (${res.status})`);
    throw new Error(message);
  }

  if (parsed === null && rawText.trim().length > 0) {
    throw new Error(
      'Received a non-JSON response from the API server. Verify the Node.js backend and database configuration.'
    );
  }

  return parsed as T;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isCacheableGet =
    method === 'GET' &&
    options.cache !== 'no-store' &&
    options.cache !== 'reload' &&
    !options.signal;

  if (isCacheableGet) {
    const cacheKey = `${memoryToken || 'cookie'}::${url}`;
    const cached = getResponseCache.get(cacheKey);
    if (cached !== undefined) {
      return cached as T;
    }

    const inflight = inflightGetRequests.get(cacheKey);
    if (inflight) {
      return inflight as Promise<T>;
    }

    const task = executeFetch<T>(url, options)
      .then((data) => {
        getResponseCache.set(cacheKey, data);
        return data;
      })
      .finally(() => {
        inflightGetRequests.delete(cacheKey);
      });

    inflightGetRequests.set(cacheKey, task);
    return task;
  }

  const result = await executeFetch<T>(url, options);
  if (method !== 'GET' && method !== 'HEAD') {
    clearApiCache();
  }
  return result;
}
