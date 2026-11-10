import {
  constants,
  createCipheriv,
  createDecipheriv,
  createHash,
  publicEncrypt,
  randomBytes,
} from 'node:crypto';
import { cookie, field as f, mergeCookies, str } from '@main/online/http.js';
import type { Json } from '@main/online/http.js';
import { qqRequest } from '@main/online/catalog.js';
import { kugou, neteaseWeb } from '@main/online/platforms.js';
import type { Credentials } from '@main/online/platforms.js';
import type { MusicProvider } from '@shared/music-catalog.js';

// Refresh only a copy: a late response must never mutate credentials belonging to a newer login.
export async function renewSession(
  provider: MusicProvider,
  previous: Credentials,
  signal?: AbortSignal,
): Promise<Credentials | null> {
  const c = { ...previous };
  if (provider === 'netease') {
    const v = await neteaseWeb(c, '/api/login/token/refresh', signal);
    if (f(v, 'code') === 200 && cookie(c.cookie, 'MUSIC_U')) return c;
    if (f(v, 'code') === 301) return null;
    const code = str(f(v, 'code')) || '缺少返回码';
    if (f(v, 'code') === 400)
      throw new Error('网易云拒绝刷新当前授权（400）；扫码授权可能不支持续期，到期需重新登录');
    throw new Error(`网易云登录续期未成功（${code}）`);
  }
  if (provider === 'qq') {
    const saved = c.qq_refresh;
    const key = ['qm_keyst', 'qqmusic_key', 'music_key', 'wxskey']
      .map((k) => cookie(c.cookie, k))
      .find(Boolean);
    if (!key) return null;
    const v =
      saved && f(saved, 'refresh_key')
        ? await qqRequest(
            c,
            'music.login.LoginServer',
            'Login',
            {
              openid: str(f(saved, 'openid')),
              refresh_token: str(f(saved, 'refresh_token')),
              str_musicid: c.user_id,
              musickey: key,
              unionid: str(f(saved, 'unionid')),
              refresh_key: str(f(saved, 'refresh_key')),
              loginMode: 2,
            },
            false,
            signal,
          )
        : await qqRequest(
            c,
            'QQConnectLogin.LoginServer',
            'QQLogin',
            {
              musicid: c.user_id,
              musickey: key,
              expired_in: 7776000,
            },
            false,
            signal,
          );
    const musicKey = str(f(v, 'musickey'));
    if (!musicKey) return null;
    const id = str(f(v, 'str_musicid')) || str(f(v, 'musicid'));
    if (id && id !== c.user_id) throw new Error('QQ 续期返回了其他账号');
    c.cookie = mergeCookies(c.cookie, [`qm_keyst=${musicKey}`, `qqmusic_key=${musicKey}`], null);
    c.qq_refresh = v;
    return c;
  }
  const now = Date.now();
  const secret = randomBytes(8).toString('hex');
  const key = createHash('md5').update(secret).digest('hex');
  const encrypt = (value: Json, aesKey: string, iv: string) => {
    const cipher = createCipheriv('aes-256-cbc', Buffer.from(aesKey), Buffer.from(iv));
    return Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString('hex');
  };
  const publicKey = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDIAG7QOELSYoIJvTFJhMpe1s/gbjDJX51HBNnEl5HXqTW6lQ7LC8jr9fWZTwusknp+sVGzwd40MwP6U5yDE27M/X1+UR4tvOGOqp94TJtQ1EPnWGWXngpeIW5GxoQGao1rmYWAu6oi1z9XkChrsUdC6DJE5E221wf/4WLFxwAtRQIDAQAB
-----END PUBLIC KEY-----`;
  const padded = Buffer.alloc(128);
  padded.write(JSON.stringify({ clienttime_ms: now, key: secret }));
  const v = await kugou(
    c,
    '/v5/login_by_token',
    {},
    {
      dfid: '-',
      plat: 1,
      t1: 0,
      t2: 0,
      t3: 'MCwwLDAsMCwwLDAsMCwwLDA=',
      p3: encrypt(
        { clienttime: Math.floor(now / 1000), token: cookie(c.cookie, 'token') },
        '90b8382a1bb4ccdcf063102053fd75b8',
        'f063102053fd75b8',
      ),
      pk: publicEncrypt({ key: publicKey, padding: constants.RSA_NO_PADDING }, padded).toString(
        'hex',
      ),
      params: encrypt({}, key, key.slice(-16)),
      userid: c.user_id,
      clienttime_ms: now,
    },
    false,
    'login.user.kugou.com',
    signal,
  );
  if (f(v, 'status') !== 1) {
    if (Number(f(v, 'error_code')) === 20018) return null;
    throw new Error(`酷狗登录续期未成功（${str(f(v, 'error_code'))}）`);
  }
  const encrypted = str(f(v, 'data', 'secu_params'));
  let data = f(v, 'data');
  if (encrypted) {
    const decipher = createDecipheriv('aes-256-cbc', Buffer.from(key), Buffer.from(key.slice(-16)));
    const text = Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'hex')),
      decipher.final(),
    ]).toString();
    data = text.startsWith('{') ? (JSON.parse(text) as Json) : { token: text };
  }
  const token = str(f(data, 'token'));
  if (!token) throw new Error('酷狗续期未返回有效凭据');
  const id = str(f(data, 'userid'));
  if (id && id !== c.user_id) throw new Error('酷狗续期返回了其他账号');
  c.cookie = mergeCookies(c.cookie, [`token=${token}`], null);
  return c;
}
