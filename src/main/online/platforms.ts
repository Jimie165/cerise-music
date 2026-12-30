import { constants, createCipheriv, createHash, publicEncrypt } from 'node:crypto';
import { cookie, field, json, mergeCookies, request, str, url } from '@main/online/http.js';
import type { Json } from '@main/online/http.js';
export interface Credentials {
  cookie: string;
  user_id: string;
  nickname: string;
  device_id: string;
  qq_refresh?: Json;
  loginAt?: number;
}
const md5 = (value: string): string => createHash('md5').update(value).digest('hex');
export async function neteaseQr(c: Credentials, key?: string): Promise<Json> {
  const path = `/api/login/qrcode/${key ? 'client/login' : 'unikey'}`;
  const payload = JSON.stringify({
    type: 3,
    e_r: false,
    header: {
      os: 'pc',
      appver: '3.0.18.203152',
      deviceId: c.device_id,
      NMTID: cookie(c.cookie, 'NMTID'),
      __csrf: cookie(c.cookie, '__csrf'),
      requestId: String(Date.now()),
    },
    ...(key ? { key } : {}),
  });
  const digest = md5(`nobody${path}use${payload}md5forencrypt`);
  const cipher = createCipheriv('aes-128-ecb', Buffer.from('e82ckenh8dichen8'), null);
  const encrypted = Buffer.concat([
    cipher.update(`${path}-36cd479b6b5-${payload}-36cd479b6b5-${digest}`),
    cipher.final(),
  ])
    .toString('hex')
    .toUpperCase();
  const response = await request(
    `https://interface.music.163.com${path.replace('/api/', '/eapi/')}`,
    {
      method: 'POST',
      headers: {
        Referer: 'https://music.163.com/',
        Cookie: `os=pc; appver=3.0.18.203152; deviceId=${c.device_id}; ${c.cookie}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `params=${encrypted}`,
    },
  );
  const body = (await response.json()) as Json;
  c.cookie = mergeCookies(c.cookie, response.headers.getSetCookie(), body);
  return body;
}
function cbc(value: string, key: string): string {
  const cipher = createCipheriv('aes-128-cbc', Buffer.from(key), Buffer.from('0102030405060708'));
  return Buffer.concat([cipher.update(value), cipher.final()]).toString('base64');
}
export async function neteaseWeb(
  c: Credentials,
  path: string,
  signal?: AbortSignal,
): Promise<Json> {
  const params = cbc(
    cbc(JSON.stringify({ csrf_token: cookie(c.cookie, '__csrf') }), '0CoJUm6Qyw8W8jud'),
    'abcdefghijklmnop',
  );
  const response = await request(`https://music.163.com${path.replace('/api/', '/weapi/')}`, {
    signal: signal ?? null,
    method: 'POST',
    headers: {
      Referer: 'https://music.163.com/',
      Cookie: c.cookie,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      params,
      encSecKey:
        'd15a1683c992095d0c234c19966605c5c5964911268bbeda8cb8d08d834913e59d53b32358903a121b5fca784c1f5ae44951fd02524df58ecc98e52cc7cf8689b42c2e93ddf05b0592512d87f5960467e2f086c018849d76014d323500e30f13ef4cafbb0cf5a66731a3f1776c75ca35d0062dac70a3e33245afabcf47938487',
    }).toString(),
  });
  const body = (await response.json()) as Json;
  c.cookie = mergeCookies(c.cookie, response.headers.getSetCookie(), body);
  return body;
}
export async function neteaseAccount(c: Credentials): Promise<Credentials> {
  if (!cookie(c.cookie, 'MUSIC_U')) throw new Error('LOGIN_FAILED: 尚未收到登录凭证');
  let v = await neteaseWeb(c, '/api/w/nuser/account/get');
  let id = str(field(v, 'profile', 'userId')) || str(field(v, 'account', 'id'));
  if (Number(field(v, 'code')) !== 200 || !id || id === '0') {
    v = await neteaseWeb(c, '/api/nuser/account/get');
    id = str(field(v, 'profile', 'userId')) || str(field(v, 'account', 'id'));
  }
  if (Number(field(v, 'code')) !== 200 || !id || id === '0')
    throw new Error('LOGIN_FAILED: 授权凭证尚未通过账号校验，请重试登录确认');
  return { ...c, user_id: id, nickname: str(field(v, 'profile', 'nickname')) || `音乐账号 ${id}` };
}
// Kugou requests identify as the concept (lite) client: its VIP is honored only for this
// identity, and standard VIP is honored there as well.
export const kugouClient = {
  appid: '3116',
  clientver: '11440',
  salt: 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA',
} as const;
const kugouPublicKey = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDECi0Np2UR87scwrvTr72L6oO01rBbbBPriSDFPxr3Z5syug0O24QyQO8bg27+0+4kBzTBTBOZ/WWU0WryL1JSXRTXLgFVxtzIY41Pe7lPOgsfTCn5kZcvKhYKJesKnnJDNr5/abvTGf+rHG3YRwsCHcQ08/q6ifSioBszvb3QiwIDAQAB
-----END PUBLIC KEY-----`;
// Raw RSA with zero padding, as the concept client encrypts its session fields.
export function kugouRsa(value: Json): string {
  const padded = Buffer.alloc(128);
  padded.write(JSON.stringify(value));
  return publicEncrypt({ key: kugouPublicKey, padding: constants.RSA_NO_PADDING }, padded).toString(
    'hex',
  );
}
export const kugouDev = (c: Credentials): string => c.device_id.slice(0, 10).toUpperCase();
export async function kugou(
  c: Credentials,
  path: string,
  params: Record<string, string>,
  body?: Json,
  web = true,
  router = 'cloudlist.service.kugou.com',
  signal?: AbortSignal,
): Promise<Json> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const query: Record<string, string> = {
    dfid: '-',
    mid: c.device_id || '-',
    uuid: '-',
    appid: kugouClient.appid,
    clientver: kugouClient.clientver,
    clienttime: timestamp,
    ...params,
  };
  if (path === '/v5/url')
    query['key'] = md5(
      `${query['hash']!}185672dd44712f60bb1736df5a377e82${query['appid']!}${query['mid']!}${query['userid'] ?? '0'}`,
    );
  const content = body === undefined ? '' : JSON.stringify(body);
  const salt = web ? 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt' : kugouClient.salt;
  query['signature'] = md5(
    salt +
      Object.keys(query)
        .sort()
        .map((key) => `${key}=${query[key]!}`)
        .join('') +
      content +
      salt,
  );
  return json(
    url(`${web ? 'https://login-user.kugou.com' : 'https://gateway.kugou.com'}${path}`, query),
    {
      signal: signal ?? null,
      method: content ? 'POST' : 'GET',
      headers: {
        'User-Agent': 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi',
        mid: c.device_id || '-',
        dfid: '-',
        clienttime: timestamp,
        Cookie: c.cookie,
        ...(!web && router ? { 'x-router': router } : {}),
        ...([
          '/kmr/v2/albums',
          '/v1/album_audio/lite',
          '/kmr/v3/author',
          '/kmr/v1/author/albums',
          '/kmr/v1/audio_group/author',
        ].includes(path)
          ? { 'kg-tid': '255' }
          : {}),
        ...(content ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(content ? { body: content } : {}),
    },
  );
}
export function qqAccount(c: Credentials): Credentials | null {
  const names =
    cookie(c.cookie, 'login_type') === '2'
      ? ['wxuin', 'uin', 'qqmusic_uin', 'p_uin']
      : ['uin', 'qqmusic_uin', 'wxuin', 'p_uin'];
  const id = names.map((key) => cookie(c.cookie, key).replace(/^o+/, '')).find(Boolean);
  if (
    !id ||
    !['qm_keyst', 'qqmusic_key', 'music_key', 'wxskey'].some((key) => cookie(c.cookie, key))
  )
    return null;
  return { ...c, user_id: id, nickname: `音乐账号 ${id}` };
}
export async function valid(
  provider: string,
  c: Credentials,
  signal?: AbortSignal,
): Promise<boolean> {
  if (provider === 'netease') {
    if (!cookie(c.cookie, 'MUSIC_U')) return false;
    const v = await neteaseWeb(c, '/api/w/nuser/account/get', signal);
    if (Number(field(v, 'code')) === 301) return false;
    if (Number(field(v, 'code')) === 200) {
      if (Number(field(v, 'account', 'id')) > 0 || Number(field(v, 'profile', 'userId')) > 0)
        return true;
      if (
        v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        v['account'] === null &&
        v['profile'] === null
      )
        return false;
    }
    throw new Error('暂时无法确认网易云音乐登录状态');
  }
  if (provider === 'kugou') {
    const token = cookie(c.cookie, 'token');
    if (!token || !c.user_id) return false;
    const v = await kugou(
      c,
      '/v7/get_all_list',
      { plat: '1', userid: c.user_id, token },
      { userid: c.user_id, token, total_ver: 979, type: 2, page: 1, pagesize: 1 },
      false,
      'cloudlist.service.kugou.com',
      signal,
    );
    if (field(v, 'status') === 1 && field(v, 'error_code') === 0) return true;
    if (Number(field(v, 'error_code')) === 20018) return false;
    const message = ['error', 'error_msg', 'message', 'errmsg']
      .map((key) => str(field(v, key)))
      .join(' ')
      .toLowerCase();
    if (/未登录|请先登录|登录已过期|登录失效|token.*(expired|invalid|过期|失效|无效)/.test(message))
      return false;
    throw new Error('暂时无法确认酷狗音乐登录状态');
  }
  const key = ['qm_keyst', 'qqmusic_key', 'music_key', 'wxskey']
    .map((name) => cookie(c.cookie, name))
    .find(Boolean);
  if (!key || !c.user_id) return false;
  let gtk = 5381;
  for (const byte of Buffer.from(key)) gtk = (gtk * 33 + byte) >>> 0;
  // A public profile can still be readable after the playback credential expires.
  const v = await json('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    signal: signal ?? null,
    method: 'POST',
    headers: { Referer: 'https://y.qq.com/', Cookie: c.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      comm: {
        uin: c.user_id,
        authst: key,
        ct: 19,
        cv: 2201,
        g_tk: gtk & 0x7fffffff,
        format: 'json',
        ...(field(c.qq_refresh ?? null, 'loginType') !== null
          ? { tmeLoginType: field(c.qq_refresh!, 'loginType') }
          : {}),
      },
      req_0: { module: 'music.UserInfo.userInfoServer', method: 'GetLoginUserInfo', param: {} },
    }),
  });
  const code = field(v, 'req_0', 'code') ?? field(v, 'code');
  if (field(v, 'code') === 0 && code === 0 && field(v, 'req_0', 'data', 'info') !== null)
    return true;
  if ([1000, 104400, 104401].includes(Number(code))) return false;
  throw new Error('暂时无法确认 QQ 音乐登录状态');
}
