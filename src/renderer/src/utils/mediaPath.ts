import { onlineArtworkCandidates, onlineArtworkThumbnail } from '@shared/online-artwork';
import type { CoverThumbnailSize } from '@shared/online-artwork';

interface OnlineCoverRequest {
  pending?: Promise<string | null>;
  failures: number;
  retryAt: number;
  permanent: boolean;
}
const onlineCovers = new Map<string, OnlineCoverRequest>();
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
function canRetryCoverUrl(url: string): boolean {
  const request = onlineCovers.get(url);
  return !request || (!request.pending && !request.permanent && request.retryAt <= Date.now());
}

export function canRetryOnlineCover(
  path: string | null | undefined,
  size?: CoverThumbnailSize,
): boolean {
  if (!online()) return false;
  const candidates = onlineArtworkCandidates(path, size);
  return (
    !candidates.some((url) => onlineCovers.get(url)?.pending !== undefined) &&
    candidates.some(canRetryCoverUrl)
  );
}

export function refreshFailedOnlineCovers(): void {
  for (const [key, request] of onlineCovers) {
    if (!request.pending) onlineCovers.delete(key);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('app:retry-online-covers'));
  }
}

function waitForCoverRetry(ms: number): Promise<boolean> {
  if (!online()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (resume: boolean) => {
      clearTimeout(timer);
      window.removeEventListener('offline', offline);
      resolve(resume);
    };
    const offline = () => finish(false);
    const timer = setTimeout(() => finish(online()), ms);
    window.addEventListener('offline', offline, { once: true });
  });
}

/**
 * Platform artwork is cached by the main process and read back through cerise-resource, which
 * carries CORS headers: the now-playing background and theme sampling need the image pixels,
 * and QQ / Kugou CDNs do not allow cross-origin reads.
 */
function resolveOnlineCoverFile(url: string): Promise<string | null> {
  const previous = onlineCovers.get(url);
  if (previous?.pending) return previous.pending;
  const cacheOnly = !online();
  if (!cacheOnly && !canRetryCoverUrl(url)) return Promise.resolve(null);
  const state = previous ?? { failures: 0, retryAt: 0, permanent: false };
  if (!cacheOnly && state.retryAt) {
    state.failures = 0;
    state.retryAt = 0;
  }
  onlineCovers.set(url, state);
  const request = (async () => {
    if (cacheOnly) {
      const result = await window.cerise.online.cover(url, true);
      return 'path' in result ? result.path : null;
    }
    while (state.failures < 3 && online()) {
      // A paused cycle retains its budget and its remaining backoff delay.
      if (state.failures && !(await waitForCoverRetry(state.failures === 1 ? 1000 : 3000)))
        return null;
      if (!online()) return null;
      const result = await window.cerise.online.cover(url, false);
      if ('path' in result) {
        state.failures = 0;
        return result.path;
      }
      if (!result.retryable) {
        state.permanent = true;
        return null;
      }
      state.failures++;
    }
    if (state.failures >= 3) state.retryAt = Date.now() + 30_000;
    return null;
  })().finally(() => {
    state.pending = undefined;
    if (!state.failures && !state.permanent) onlineCovers.delete(url);
  });
  state.pending = request;
  return request;
}

export function getAppDataDir(): Promise<string> {
  return window.cerise.local.directories().then((directories) => directories.data);
}

export function getAppCacheDir(): Promise<string> {
  return window.cerise.local.directories().then((directories) => directories.cache);
}

export function resolveLocalPath(relativePath: string): Promise<string | null> {
  return relativePath ? window.cerise.local.resourceUrl(relativePath) : Promise.resolve(null);
}

/** Last resolved URLs, so a cover shown before can render without waiting for its lookup. */
const resolvedMedia = new Map<string, string>();
const mediaKey = (path: string, size?: CoverThumbnailSize) => `${size ?? ''}|${path}`;

export function knownMediaPath(
  path: string | null | undefined,
  size?: CoverThumbnailSize,
): string | null {
  return (path && resolvedMedia.get(mediaKey(path, size))) || null;
}

export async function resolveMediaPath(
  path: string | null | undefined,
  size?: CoverThumbnailSize,
): Promise<string | null> {
  if (!path) return null;
  const url = await lookupMediaPath(path, size);
  if (url) resolvedMedia.set(mediaKey(path, size), url);
  else resolvedMedia.delete(mediaKey(path, size));
  return url;
}

async function lookupMediaPath(path: string, size?: CoverThumbnailSize): Promise<string | null> {
  const candidates = onlineArtworkCandidates(path, size, !online());
  if (candidates.length) {
    for (const url of candidates) {
      const file = await resolveOnlineCoverFile(url);
      if (file) {
        const thumbnail =
          size && onlineArtworkThumbnail(new URL(url), size) !== url ? size : undefined;
        return window.cerise.local.resourceUrl(file, thumbnail);
      }
    }
    return null;
  }
  if (path.startsWith('//')) return `https:${path}`;
  if (
    path.startsWith('data:') ||
    path.startsWith('blob:') ||
    path.startsWith('http:') ||
    path.startsWith('https:') ||
    path.startsWith('cerise-resource:')
  ) {
    return path;
  }
  return window.cerise.local.resourceUrl(path, size === 768 ? 512 : size);
}
