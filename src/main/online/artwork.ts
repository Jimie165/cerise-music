import { createHash } from 'node:crypto';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { OnlineCoverResult } from '@shared/online-api.js';

const MAX_SIZE = 5 * 1024 * 1024;
const EXTENSIONS = ['jpg', 'png', 'webp', 'gif'] as const;
const DOMAINS = [
  'music.126.net',
  'gtimg.cn',
  'qpic.cn',
  'qpic.qq.com',
  'y.qq.com',
  'kugou.com',
  'kgimg.com',
  'kugou.cn',
];

export function coverSource(value: string): { url: URL; referer: string } {
  const url = new URL(value.startsWith('//') ? `https:${value}` : value);
  const host = url.hostname;
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
  )
    throw new Error('不支持的封面来源');
  const referer =
    host === 'music.126.net' || host.endsWith('.music.126.net')
      ? 'https://music.163.com/'
      : host.includes('kugou') || host.endsWith('kgimg.com')
        ? 'https://www.kugou.com/'
        : 'https://y.qq.com/';
  return { url, referer };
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
  const hash = createHash('sha256').update(value).digest('hex');
  for (const extension of EXTENSIONS) {
    const path = `cache/online-covers/${hash}.${extension}`;
    try {
      await access(join(data, path));
      return { path };
    } catch {
      // Not cached in this format.
    }
  }
  if (cacheOnly) return { error: '封面尚未缓存', retryable: true };
  let result = await downloadCover(source);
  // Preserve originals within the byte limit; only oversized Netease images need CDN resizing.
  const netease =
    source.url.hostname === 'music.126.net' || source.url.hostname.endsWith('.music.126.net');
  let size = Math.min(
    2048,
    Number(source.url.searchParams.get('param')?.match(/^(\d+)y\d+$/)?.[1]) || 2048,
  );
  while (typeof result === 'number' && netease) {
    source.url.searchParams.set('param', `${size}y${size}`);
    result = await downloadCover(source);
    if (size === 1) break;
    if (typeof result === 'number')
      size = Math.max(1, Math.floor(size * Math.min(0.9, Math.sqrt(MAX_SIZE / result) * 0.95)));
  }
  if (typeof result === 'number') return { error: '封面过大', retryable: false };
  if (!Buffer.isBuffer(result)) return result;
  const bytes = result;
  const extension = imageExtension(bytes);
  if (!extension) return { error: '不支持的封面格式', retryable: false };
  const path = `cache/online-covers/${hash}.${extension}`;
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
