import { createHash } from 'node:crypto';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { OnlineCoverResult } from '@shared/online-api.js';
import { isNeteaseArtwork, neteaseThumbnail, onlineArtworkUrl } from '@shared/online-artwork.js';

const MAX_SIZE = 5 * 1024 * 1024;
const EXTENSIONS = ['jpg', 'png', 'webp', 'gif'] as const;
const pendingCovers = new Map<string, Promise<OnlineCoverResult>>();

export function coverSource(value: string): { url: URL; referer: string } {
  const url = onlineArtworkUrl(value);
  if (!url) throw new Error('不支持的封面来源');
  const host = url.hostname;
  const referer = isNeteaseArtwork(url)
    ? 'https://music.163.com/'
    : host.includes('kugou') || host.endsWith('kgimg.com')
      ? 'https://www.kugou.com/'
      : 'https://y.qq.com/';
  return { url, referer };
}

const coverCacheBase = (url: string) =>
  `cache/online-covers/${createHash('sha256').update(url).digest('hex')}`;

async function findCachedCover(data: string, base: string): Promise<string | undefined> {
  for (const extension of EXTENSIONS) {
    const path = `${base}.${extension}`;
    try {
      await access(join(data, path));
      return path;
    } catch {
      // Not cached in this format.
    }
  }
  return undefined;
}

function imageExtension(bytes: Buffer): (typeof EXTENSIONS)[number] | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
    return 'webp';
  if (bytes.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  return null;
}

async function downloadCover(
  source: ReturnType<typeof coverSource>,
): Promise<Buffer | number | OnlineCoverResult> {
  let response: Response;
  try {
    response = await fetch(source.url, {
      headers: { Referer: source.referer },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return { error: '无法连接封面服务器', retryable: true };
  }
  // The outcome is decided; a connection dropped while discarding the body changes nothing.
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return {
      error: `无法读取封面（HTTP ${response.status}）`,
      retryable: response.status >= 500 || response.status === 408 || response.status === 429,
    };
  }
  const length = Number(response.headers.get('Content-Length'));
  if (length > MAX_SIZE) {
    await response.body?.cancel().catch(() => {});
    return length;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (response.body) {
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > MAX_SIZE) return size;
        chunks.push(chunk);
      }
    }
  } catch {
    return { error: '封面读取中断', retryable: true };
  }
  return Buffer.concat(chunks, size);
}

/**
 * Online artwork is cached under the data directory, so the renderer can read its pixels through
 * cerise-resource (platform CDNs such as QQ and Kugou send no CORS headers) and SMTC gets a file.
 */
export async function cacheCover(
  data: string,
  value: string,
  cacheOnly: boolean,
): Promise<OnlineCoverResult> {
  let source: ReturnType<typeof coverSource>;
  try {
    source = coverSource(value);
  } catch {
    return { error: '不支持的封面来源', retryable: false };
  }
  const original = source.url.href;
  const base = coverCacheBase(original);
  const find = async () =>
    (await findCachedCover(data, base)) ??
    (value !== original ? await findCachedCover(data, coverCacheBase(value)) : undefined);

  if (cacheOnly) {
    const path = await find();
    return path ? { path } : { error: '封面尚未缓存', retryable: true };
  }
  const key = join(data, base);
  const pending = pendingCovers.get(key);
  if (pending) return pending;
  const request = find()
    .then((path) => (path ? { path } : downloadAndCacheCover(data, base, source)))
    .finally(() => pendingCovers.delete(key));
  pendingCovers.set(key, request);
  return request;
}

async function downloadAndCacheCover(
  data: string,
  base: string,
  source: ReturnType<typeof coverSource>,
): Promise<OnlineCoverResult> {
  let result = await downloadCover(source);
  // Preserve originals within the byte limit; only oversized Netease images need CDN resizing.
  const netease = isNeteaseArtwork(source.url);
  const original = source.url;
  const dimensions = original.searchParams.get('param')?.match(/^([1-9]\d*)y([1-9]\d*)$/);
  let size = dimensions
    ? Math.min(2048, Math.max(Number(dimensions[1]), Number(dimensions[2])))
    : 2048;
  while (typeof result === 'number' && netease) {
    const resized = neteaseThumbnail(original, size);
    if (resized !== original.href)
      result = await downloadCover({ ...source, url: new URL(resized) });
    if (size <= 1) break;
    if (typeof result === 'number')
      size = Math.max(1, Math.floor(size * Math.min(0.9, Math.sqrt(MAX_SIZE / result) * 0.95)));
  }
  if (typeof result === 'number') return { error: '封面过大', retryable: false };
  if (!Buffer.isBuffer(result)) return result;
  const bytes = result;
  const extension = imageExtension(bytes);
  if (!extension) return { error: '不支持的封面格式', retryable: false };
  const path = `${base}.${extension}`;
  const target = join(data, path);
  const temporary = `${target}.${process.hrtime.bigint()}.tmp`;
  await mkdir(join(data, 'cache/online-covers'), { recursive: true });
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    try {
      await access(target);
    } catch {
      throw error;
    }
  }
  return { path };
}
