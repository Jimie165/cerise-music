import { createHash, randomBytes } from 'node:crypto';
import { access, link, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { coverSaved, holdCover, recordCover } from '@main/online/cover-cache.js';
import { qqRequest } from '@main/online/catalog.js';
import { cookie, field, json, list, request, str, url } from '@main/online/http.js';
import type { Credentials } from '@main/online/platforms.js';
import type { VideoCoverShape } from '@shared/online-api.js';

const QQ = 'https://y.qq.com/';
const NETEASE = 'https://music.163.com/';
const KUGOU = 'https://www.kugou.com/';
const MAX_VIDEO_BYTES = 12 * 1024 * 1024;
const qqVideoQualities = [40, 30, 20, 10, 60];
let neteaseGuest: Promise<string> | undefined;

function guestCookie(): Promise<string> {
  return (neteaseGuest ??= (async () => {
    const device = randomBytes(26).toString('hex').toUpperCase();
    const key = Buffer.from('3go8&$8*3*3h0k(2)2');
    const mixed = Buffer.from(device);
    for (let i = 0; i < mixed.length; i++) mixed[i] = mixed[i]! ^ key[i % key.length]!;
    const digest = createHash('md5').update(mixed).digest('base64');
    const username = Buffer.from(`${device} ${digest}`).toString('base64');
    const response = await request(url(`${NETEASE}api/register/anonimous`, { username }), {
      headers: { Referer: NETEASE, Cookie: 'os=pc', 'User-Agent': 'Mozilla/5.0' },
    });
    await response.body?.cancel();
    const token = response.headers
      .getSetCookie()
      .map((value) => cookie(value, 'MUSIC_A'))
      .find(Boolean);
    if (!token) throw new Error('网易云未返回游客凭证');
    return `MUSIC_A=${token}`;
  })().catch((error: unknown) => {
    neteaseGuest = undefined;
    throw error;
  }));
}

async function neteaseVideo(id: string, credentials: Credentials): Promise<string[]> {
  const login = cookie(credentials.cookie, 'MUSIC_U');
  const session = login ? `MUSIC_U=${login}` : await guestCookie();
  const result = await json(url(`${NETEASE}api/songplay/dynamic-cover`, { songId: id }), {
    headers: { Referer: NETEASE, Cookie: `os=pc; ${session}`, 'User-Agent': 'Mozilla/5.0' },
  });
  if (field(result, 'code') !== 200) {
    if (!login) neteaseGuest = undefined;
    throw new Error(`网易云视频封面查询失败（${str(field(result, 'code'))}）`);
  }
  const video = str(field(result, 'data', 'videoPlayUrl'));
  return video ? [video] : [];
}

// QQ 专辑有两套动态封面：dynamicCoverVid 为 3:4 竖版，headVideoVid 为 1:1 方形版。
async function qqVideo(
  id: string,
  credentials: Credentials,
): Promise<Partial<Record<VideoCoverShape, string[]>>> {
  const album = await qqRequest(
    credentials,
    'music.musichallAlbum.AlbumInfoServer',
    'GetAlbumDetail',
    {
      albumMId: id,
    },
  );
  const vids = Object.entries({
    portrait: str(field(album, 'basicInfo', 'dynamicCoverVid')),
    square: str(field(album, 'basicInfo', 'headVideoVid')),
  }).filter(([, vid]) => /^[A-Za-z0-9]{6,32}$/.test(vid));
  if (vids.length === 0) return {};
  const result = await json('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: { Referer: QQ, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
    body: JSON.stringify({
      comm: { ct: 24, cv: 0 },
      req: {
        module: 'music.stream.MvUrlProxy',
        method: 'GetMvUrls',
        param: { vids: vids.map(([, vid]) => vid) },
      },
    }),
  });
  if (field(result, 'code') !== 0 || field(result, 'req', 'code') !== 0)
    throw new Error('QQ 音乐视频封面查询失败');
  return Object.fromEntries(
    vids.map(([shape, vid]) => {
      const files = list(field(result, 'req', 'data', vid, 'mp4'));
      const urls = qqVideoQualities.flatMap((quality) => {
        const file = files.find((item) => Number(field(item, 'filetype')) === quality);
        return file ? list(field(file, 'freeflow_url')).map(str).filter(Boolean) : [];
      });
      return [shape, urls];
    }),
  );
}

// 酷狗的动态封面属于专辑且只有方形版；这个 CDN 接口固定按标准版签名。
async function kugouVideo(albumId: string): Promise<string[]> {
  const salt = 'OIlwieks28dk2k092lksi2UIkp';
  const params: Record<string, string> = {
    appid: '1005',
    clientver: '20489',
    data: JSON.stringify([{ album_id: Number(albumId) }]),
    isCdn: '1',
    query: 'audioPlay',
  };
  const signed = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]!}`)
    .join('');
  const signature = createHash('md5').update(`${salt}${signed}${salt}`).digest('hex');
  const result = await json(
    url('https://kmrcdn.service.kugou.com/v2/album/audio', { ...params, signature }),
    {
      headers: { dfid: '-', mid: '-', clienttime: String(Math.floor(Date.now() / 1000)) },
    },
  );
  if (field(result, 'status') !== 1) throw new Error('酷狗视频封面查询失败');
  const cover = field(list(field(result, 'data'))[0] ?? null, 'dycover');
  return [field(cover, 'h264_url'), ...list(field(cover, 'h264_backup_url'))]
    .map(str)
    .filter(Boolean);
}

type VideoProvider = 'netease' | 'qq' | 'kugou';

async function downloadVideo(address: string, provider: VideoProvider): Promise<Buffer | null> {
  const source = new URL(address);
  const domains =
    provider === 'netease'
      ? ['126.net']
      : provider === 'kugou'
        ? ['tencentmusic.com', 'kugou.com']
        : ['tencentmusic.com', 'gtimg.cn', 'qq.com'];
  if (
    !['http:', 'https:'].includes(source.protocol) ||
    source.username ||
    source.password ||
    source.port ||
    !domains.some((domain) => source.hostname === domain || source.hostname.endsWith(`.${domain}`))
  )
    return null;
  source.protocol = 'https:';
  const response = await request(source.href, {
    headers: { Referer: provider === 'netease' ? NETEASE : provider === 'kugou' ? KUGOU : QQ },
    redirect: 'error',
  });
  if (!response.body) return null;
  if (Number(response.headers.get('Content-Length')) > MAX_VIDEO_BYTES) {
    await response.body.cancel();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_VIDEO_BYTES) return null;
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, size);
  return bytes.toString('ascii', 4, 8) === 'ftyp' ? bytes : null;
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** 网易云和酷狗只有方形视频，shape 只对 QQ 音乐生效；QQ 专辑缺少方形版时退回竖版。 */
export async function cacheVideoCover(
  data: string,
  provider: VideoProvider,
  id: string,
  shape: VideoCoverShape,
  credentials: () => Promise<Credentials>,
): Promise<string | null> {
  for (const name of [`${provider}-${id}`, `${provider}-${id}-square`])
    holdCover(data, 'online-video-covers', name);
  const path = await findVideoCover(data, provider, id, shape, credentials);
  if (path) recordCover(data, 'online-video-covers', path);
  return path;
}

async function findVideoCover(
  data: string,
  provider: VideoProvider,
  id: string,
  shape: VideoCoverShape,
  credentials: () => Promise<Credentials>,
): Promise<string | null> {
  const file = (square: boolean) =>
    `cache/online-video-covers/${provider}-${id}${square ? '-square' : ''}.mp4`;
  const square = provider === 'qq' && shape === 'square';
  if (await exists(join(data, file(square)))) return file(square);
  if (provider === 'kugou') return saveVideo(data, file(false), await kugouVideo(id), provider);
  const account = await credentials();
  if (provider === 'netease')
    return saveVideo(data, file(false), await neteaseVideo(id, account), provider);
  const videos = await qqVideo(id, account);
  if (square && videos.square?.length) return saveVideo(data, file(true), videos.square, provider);
  const portrait = (await exists(join(data, file(false))))
    ? file(false)
    : await saveVideo(data, file(false), videos.portrait ?? [], provider);
  // 没有方形版时把竖版硬链接到方形路径，之后不再重复查询。
  if (portrait && square) await link(join(data, portrait), join(data, file(true)));
  return portrait;
}

async function saveVideo(
  data: string,
  path: string,
  urls: string[],
  provider: VideoProvider,
): Promise<string | null> {
  const target = join(data, path);
  for (const address of urls) {
    const bytes = await downloadVideo(address, provider).catch(() => null);
    if (!bytes) continue;
    await mkdir(join(data, 'cache/online-video-covers'), { recursive: true });
    const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, bytes);
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true });
    }
    recordCover(data, 'online-video-covers', path);
    coverSaved(data, 'online-video-covers', bytes.length);
    return path;
  }
  return null;
}
