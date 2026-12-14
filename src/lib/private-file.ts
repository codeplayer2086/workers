import { getAuthToken } from './api';
import { TtlCache } from './ttl-cache';

const dataUrlCache = new Map<string, Promise<string>>();
const maxImageEntries = 48;
const resolvedDataUrlCache = new TtlCache<string>({
  ttlMs: 5 * 60_000, maxEntries: maxImageEntries, leastRecentlyUsed: true,
});

export function clearPrivateFileCache() {
  dataUrlCache.clear();
  resolvedDataUrlCache.clear();
}

function buildCacheKey(src: string): string {
  return `${getAuthToken() || 'cookie'}::${src}`;
}

export function getCachedAuthenticatedDataUrl(src: string): string | null {
  if (!src) return null;
  if (src.startsWith('data:')) return src;
  if (isUncachedFile(src)) return null;
  return resolvedDataUrlCache.get(buildCacheKey(src)) ?? null;
}

function isUncachedFile(src: string) {
  return src.startsWith('/api/files/local-agent-portraits/') || src.startsWith('/api/files/docs/');
}

export async function fetchAuthenticatedDataUrl(src: string): Promise<string> {
  if (!src) return src;
  if (src.startsWith('data:')) return src;

  const noStore = isUncachedFile(src);
  const cacheKey = buildCacheKey(src);
  const resolved = noStore ? undefined : resolvedDataUrlCache.get(cacheKey);
  if (resolved) return resolved;

  const cached = noStore ? undefined : dataUrlCache.get(cacheKey);
  if (cached) return cached;

  const task = (async () => {
    const token = getAuthToken();
    const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(src, {
      headers,
      credentials: 'include',
      cache: noStore ? 'no-store' : 'default',
    });
    if (!res.ok) {
      throw new Error(`Failed to load image (${res.status})`);
    }
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Failed to encode image'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read image blob'));
      reader.readAsDataURL(blob);
    });
    return dataUrl;
  })().then(dataUrl => {
    if (dataUrl.length <= 512 * 1024 && dataUrlCache.get(cacheKey) === task) resolvedDataUrlCache.set(cacheKey, dataUrl);
    return dataUrl;
  }).finally(() => {
    if (dataUrlCache.get(cacheKey) === task) dataUrlCache.delete(cacheKey);
  });

  if (!noStore && dataUrlCache.size < maxImageEntries) dataUrlCache.set(cacheKey, task);
  return task;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  if (parts.length !== 2) {
    throw new Error('Invalid image export payload');
  }
  const mimeMatch = parts[0].match(/data:([^;]+);base64/);
  const mime = mimeMatch?.[1] || 'application/octet-stream';
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 10000);
}
