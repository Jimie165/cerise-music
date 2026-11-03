import type { SongMetadata } from '@/types';

const onlineCoverDomains = [
  'music.126.net',
  'gtimg.cn',
  'qpic.cn',
  'qpic.qq.com',
  'y.qq.com',
  'kugou.com',
  'kgimg.com',
  'kugou.cn',
];

function onlineCoverKey(path: string | null | undefined): string | null {
  if (!path) return null;
  try {
    const url = new URL(path.startsWith('//') ? `https:${path}` : path);
    return ['http:', 'https:'].includes(url.protocol) &&
      onlineCoverDomains.some(
        (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`),
      )
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function isOnlineCoverPath(path: string | null | undefined): boolean {
  return onlineCoverKey(path) !== null;
}

export function canRetryOnlineCover(path: string | null | undefined): boolean {
  return onlineCoverKey(path) !== null;
}

export function refreshFailedOnlineCovers(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('app:retry-online-covers'));
  }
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

export function resolveMediaPath(path: string | null | undefined): Promise<string | null> {
  if (!path) return Promise.resolve(null);
  if (path.startsWith('//')) return Promise.resolve(`https:${path}`);
  if (
    path.startsWith('data:') ||
    path.startsWith('blob:') ||
    path.startsWith('http:') ||
    path.startsWith('https:') ||
    path.startsWith('cerise-resource:')
  ) {
    return Promise.resolve(path);
  }
  return window.cerise.local.resourceUrl(path);
}

export function resolveCover(song: SongMetadata): Promise<string | null> {
  if (song.cover_path) {
    return resolveMediaPath(song.cover_path);
  }
  return Promise.resolve(null);
}

export type CoverThumbnailSize = 128 | 512;

export function getCoverThumbnailPath(
  path: string | null | undefined,
  size: CoverThumbnailSize,
): string | null {
  if (!path) return null;
  const normalized = path.replace(/\\/g, '/');
  const match = normalized.match(/^(cache\/covers\/)([^/]+)\.(jpg|jpeg|png|gif|webp)$/i);
  if (!match || match[2]?.includes('.thumb')) return null;
  return `${match[1]}${match[2]}.thumb-${size}.jpg`;
}
