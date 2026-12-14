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

export function getCachedApiResponse<T>(url: string): T | undefined {
  return getResponseCache.get(`${memoryToken || 'cookie'}::${url}`) as T | undefined;
}

const writeDependencies: { write: RegExp; read: RegExp }[] = [
  {
    write: /^\/api\/(workers|worker-workspace|worker-approvals|contract-settings)(?:\/|$)/,
    read: /^\/api\/(workers|worker-workspace|worker-approvals|contract-settings|candidates|company-placements|admin\/overview|employee|agent\/overview)(?:\/|$)/,
  },
  {
    write: /^\/api\/cash-flow(?:\/|$)/,
    read: /^\/api\/(cash-flow|worker-workspace|admin\/overview|employee\/activities)(?:\/|$)/,
  },
];

function invalidateAfterWrite(url: string) {
  const path = url.split('?')[0];
  const dependency = writeDependencies.find(item => item.write.test(path));
  if (!dependency) { clearApiCache(); return; }
  const invalid = (key: string) => dependency.read.test(key.slice(key.indexOf('::') + 2).split('?')[0]);
  getResponseCache.deleteWhere(invalid);
  for (const key of inflightGetRequests.keys()) {
    if (invalid(key)) inflightGetRequests.delete(key);
  }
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
    !options.signal;

  if (isCacheableGet) {
    const cacheKey = `${memoryToken || 'cookie'}::${url}`;
    const cached = getResponseCache.get(cacheKey);
    if (cached !== undefined && options.cache !== 'reload') {
      return cached as T;
    }

    const inflight = inflightGetRequests.get(cacheKey);
    if (inflight) {
      return inflight as Promise<T>;
    }

    const task = executeFetch<T>(url, options)
      .then((data) => {
        if (inflightGetRequests.get(cacheKey) === task) getResponseCache.set(cacheKey, data);
        return data;
      })
      .finally(() => {
        if (inflightGetRequests.get(cacheKey) === task) inflightGetRequests.delete(cacheKey);
      });

    inflightGetRequests.set(cacheKey, task);
    return task;
  }

  const result = await executeFetch<T>(url, options);
  if (method !== 'GET' && method !== 'HEAD') {
    invalidateAfterWrite(url);
  }
  return result;
}
