import { createHash } from 'node:crypto';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { coverSaved, holdCover, recordCover } from '@main/online/cover-cache.js';
import type { OnlineCoverResult } from '@shared/online-api.js';
import { isNeteaseArtwork, onlineArtworkAtMost, onlineArtworkUrl } from '@shared/online-artwork.js';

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
  `cache/online-covers/${createHash('sha256').update(`v2:${url}`).digest('hex')}`;

async function findCachedCover(data: string, base: string): Promise<string | undefined> {
  holdCover(data, 'online-covers', base);
  for (const extension of EXTENSIONS) {
    const path = `${base}.${extension}`;
    try {
      await access(join(data, path));
      recordCover(data, 'online-covers', path);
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

interface Dimensions {
  width: number;
  height: number;
}
interface Oversized {
  bytes: number;
  dimensions: Dimensions | null;
}

/** Formats whose header gives the pixel size; for others an oversized download stops early. */
const measurable = new Set(['jpg', 'png', 'gif']);

/** Reads the pixel size from a JPEG, PNG or GIF header. */
function imageDimensions(bytes: Buffer): Dimensions | null {
  const extension = imageExtension(bytes);
  const valid = (width: number, height: number) => (width && height ? { width, height } : null);
  if (extension === 'png' && bytes.length >= 24)
    return valid(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
  if (extension === 'gif' && bytes.length >= 10)
    return valid(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
  if (extension !== 'jpg') return null;
  for (let offset = 2; offset + 9 <= bytes.length && bytes[offset] === 0xff;) {
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset++; // Fill byte before a marker.
      continue;
    }
    // Scan data or the end of the image comes after any frame header.
    if (marker === 0xda || marker === 0xd9) return null;
    // Start-of-frame markers, excluding DHT, JPG and DAC which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return valid(bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5));
    // Standalone markers have no length field.
    offset +=
      marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)
        ? 2
        : 2 + bytes.readUInt16BE(offset + 2);
  }
  return null;
}

const HEADER_LIMIT = 512 * 1024;
const isOversized = (result: Buffer | Oversized | OnlineCoverResult): result is Oversized =>
  !Buffer.isBuffer(result) && 'bytes' in result;

async function downloadCover(
  source: ReturnType<typeof coverSource>,
): Promise<Buffer | Oversized | OnlineCoverResult> {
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
  const length = Number(response.headers.get('Content-Length')) || 0;
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  // An oversized image is read only far enough to learn its dimensions.
  const oversized = async (ended = false): Promise<Oversized | null> => {
    if (Math.max(length, size) <= MAX_SIZE) return null;
    const head = Buffer.concat(chunks, size);
    const dimensions = imageDimensions(head);
    const readable = size < 12 || measurable.has(imageExtension(head) ?? '');
    if (!dimensions && !ended && readable && size < HEADER_LIMIT) return null;
    await reader?.cancel().catch(() => {});
    return { bytes: Math.max(length, size), dimensions };
  };
  try {
    while (reader) {
      const result = await oversized();
      if (result) return result;
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      chunks.push(value);
    }
  } catch {
    return { error: '封面读取中断', retryable: true };
  }
  return (await oversized(true)) ?? Buffer.concat(chunks, size);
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
  // Images within the byte limit keep their original bytes. A larger one is replaced by the
  // largest version the CDN serves within the limit.
  const original = source.url;
  const requested = original.searchParams.get('param')?.match(/^([1-9]\d*)y([1-9]\d*)$/);
  const dimensions =
    (isOversized(result) && result.dimensions) ||
    (requested ? { width: Number(requested[1]), height: Number(requested[2]) } : undefined);
  let longest = dimensions ? Math.max(dimensions.width, dimensions.height) : 2048;
  let previous = original.href;
  while (isOversized(result) && longest > 1) {
    const served = result.dimensions;
    const base = served ? Math.min(longest, Math.max(served.width, served.height)) : longest;
    longest = Math.floor(base * Math.min(0.9, Math.sqrt(MAX_SIZE / result.bytes) * 0.95));
    const smaller = longest >= 1 && onlineArtworkAtMost(original, longest, dimensions);
    if (!smaller) break;
    // QQ serves fixed sizes, so a slightly smaller request can name the same image.
    if (smaller === previous) continue;
    previous = smaller;
    result = await downloadCover({ ...source, url: new URL(smaller) });
  }
  if (isOversized(result)) return { error: '封面过大', retryable: false };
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
  recordCover(data, 'online-covers', path);
  coverSaved(data, 'online-covers', bytes.length);
  return { path };
}
