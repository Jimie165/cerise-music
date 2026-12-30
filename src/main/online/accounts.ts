import { BrowserWindow, safeStorage, session } from 'electron';
import type { Session } from 'electron';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { cookie, field, str } from '@main/online/http.js';
import {
  kugou,
  kugouClient,
  kugouDev,
  neteaseAccount,
  neteaseQr,
  qqAccount,
  valid,
} from '@main/online/platforms.js';
import type { Credentials } from '@main/online/platforms.js';
import type { MusicProvider, OnlineAccount, OnlineLogin } from '@shared/online-api.js';
import { renewSession } from '@main/online/session.js';
const providers: MusicProvider[] = ['netease', 'qq', 'kugou'];
interface Pending extends OnlineLogin {
  credentials: Credentials;
  browser?: BrowserWindow;
  session?: Session;
  detachParent?: () => void;
}
export function musicProvider(value: unknown): MusicProvider {
  if (!providers.includes(value as MusicProvider)) throw new Error('不支持的音乐平台');
  return value as MusicProvider;
}
export function allowedLoginUrl(provider: MusicProvider, value: string): boolean {
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    (provider === 'netease'
      ? ['music.163.com', 'dl.reg.163.com', 'reg.163.com'].includes(url.hostname)
      : url.hostname === 'qq.com' || url.hostname.endsWith('.qq.com'))
  );
}
export class OnlineAccounts {
  private credentials: Partial<Record<MusicProvider, Credentials>> = {};
  private pending = new Map<MusicProvider, Pending>();
  private generations = new Map<MusicProvider, string>();
  private persistence: Promise<void> = Promise.resolve();
  private readonly file: string;
  private expired = new Set<MusicProvider>();
  private checkedAt = new Map<MusicProvider, number>();
  private renewedAt = new Map<MusicProvider, number>();
  private failureCheckedAt = new Map<MusicProvider, number>();
  private checking = new Map<MusicProvider, Promise<void>>();
  private closing = false;
  private sessionChecks = new AbortController();
  constructor(file: string) {
    this.file = file;
  }
  async load(): Promise<void> {
    let bytes: Buffer;
    try {
      bytes = await readFile(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    this.credentials = JSON.parse((await safeStorage.decryptStringAsync(bytes)).result) as Partial<
      Record<MusicProvider, Credentials>
    >;
  }
  private persist(change: () => void): Promise<void> {
    const work = this.persistence.then(async () => {
      if (!(await safeStorage.isAsyncEncryptionAvailable()))
        throw new Error('无法访问系统加密的账号凭证');
      const previous = { ...this.credentials };
      change();
      try {
        const bytes = await safeStorage.encryptStringAsync(JSON.stringify(this.credentials));
        await writeFile(`${this.file}.tmp`, bytes);
        await rename(`${this.file}.tmp`, this.file);
      } catch (error) {
        this.credentials = previous;
        throw error;
      }
    });
    this.persistence = work.catch(() => {});
    return work;
  }
  async catalogCredentials(provider: MusicProvider): Promise<Credentials> {
    await this.persistence;
    return (
      this.credentials[provider] ?? {
        cookie: '',
        user_id: '',
        nickname: '',
        device_id: randomUUID().replaceAll('-', ''),
      }
    );
  }
  async accounts(check = true): Promise<(OnlineAccount & { loginAt?: number })[]> {
    await this.persistence;
    return Promise.all(
      providers.map(async (provider) => {
        if (check) await this.checkSession(provider);
        const c = this.credentials[provider];
        const expired = this.expired.has(provider);
        return {
          provider,
          connected: !!c?.user_id && !expired,
          expired,
          ...(!check && c?.loginAt && { loginAt: c.loginAt }),
          user_id: c?.user_id ?? '',
          nickname: c?.nickname ?? '',
        };
      }),
    );
  }
  private checkSession(provider: MusicProvider, force = false): Promise<void> {
    const running = this.checking.get(provider);
    if (running) return running;
    if (this.closing || (!force && Date.now() - (this.checkedAt.get(provider) ?? 0) < 3_600_000))
      return Promise.resolve();
    const work = this.inspectSession(provider).finally(() => this.checking.delete(provider));
    this.checking.set(provider, work);
    return work;
  }
  private async inspectSession(provider: MusicProvider): Promise<void> {
    await this.persistence;
    let c = this.credentials[provider];
    if (!c?.user_id || this.closing) return;
    this.checkedAt.set(provider, Date.now());
    if (Date.now() - (this.renewedAt.get(provider) ?? 0) >= 4 * 3_600_000) {
      this.renewedAt.set(provider, Date.now());
      try {
        const next = await renewSession(provider, c, this.sessionChecks.signal);
        if (next && !this.closing && this.credentials[provider] === c) {
          const sent = c;
          await this.persist(() => {
            if (!this.closing && this.credentials[provider] === sent)
              this.credentials[provider] = next;
          });
          if (this.credentials[provider] !== next) return;
          c = next;
        }
      } catch (error) {
        if (this.closing) return;
        console.warn(
          `${provider} 自动续期失败:`,
          error instanceof Error ? error.message : '请求失败',
        );
      }
    }
    try {
      const active = await valid(provider, { ...c }, this.sessionChecks.signal);
      if (this.closing || this.credentials[provider] !== c) return;
      if (active) {
        if (this.expired.delete(provider)) this.changed();
        return;
      }
      if (this.expired.has(provider)) return;
      this.expired.add(provider);
      this.changed();
      for (const window of BrowserWindow.getAllWindows())
        window.webContents.send('local:event', {
          name: 'online-music:session-expired',
          payload: provider,
        });
    } catch (error) {
      if (this.closing) return;
      console.warn(
        `无法确认 ${provider} 账号状态:`,
        error instanceof Error ? error.message : '请求失败',
      );
    }
  }
  async withSession<T>(
    provider: MusicProvider,
    operation: (c: Credentials) => Promise<T>,
  ): Promise<T> {
    const sent = await this.catalogCredentials(provider);
    try {
      return await operation(sent);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      if (
        sent.user_id &&
        this.credentials[provider] === sent &&
        Date.now() - (this.failureCheckedAt.get(provider) ?? 0) >= 30_000
      ) {
        this.failureCheckedAt.set(provider, Date.now());
        // A failed song may be restricted or the network may be down. Never hold up
        // playback or source switching while the independent account check runs.
        void this.checkSession(provider, true).catch(console.error);
      }
      if (this.expired.has(provider)) {
        const names = { qq: 'QQ 音乐', netease: '网易云音乐', kugou: '酷狗音乐' };
        throw new Error(`SESSION_EXPIRED: ${names[provider]} 授权已过期，请重新连接账号`, {
          cause: error,
        });
      }
      throw error;
    }
  }
  async cancel(provider: MusicProvider, key?: string): Promise<void> {
    const active = this.pending.get(provider);
    if (key && active?.key !== key) return;
    this.generations.delete(provider);
    this.pending.delete(provider);
    active?.detachParent?.();
    if (active?.browser && !active.browser.isDestroyed()) active.browser.destroy();
    await Promise.all([this.persistence, active?.session?.clearStorageData()]);
  }
  async login(provider: MusicProvider, web: boolean, parent: BrowserWindow): Promise<OnlineLogin> {
    if (web && provider !== 'netease') throw new Error('此平台不支持该登录方式');
    const cleanup = this.cancel(provider);
    const generation = randomUUID();
    this.generations.set(provider, generation);
    await cleanup;
    if (this.generations.get(provider) !== generation || parent.isDestroyed())
      throw new Error('CANCELLED: 登录已取消');
    const credentials: Credentials = {
      cookie: '',
      user_id: '',
      nickname: '',
      device_id: randomUUID().replaceAll('-', ''),
    };
    const pending: Pending = {
      key: generation,
      image: '',
      expires_at: Math.floor(Date.now() / 1000) + 300,
      status: 'waiting',
      web: web || provider === 'qq',
      credentials,
    };
    if (!pending.web) {
      let qrUrl: string;
      if (provider === 'netease') {
        const v = await neteaseQr(credentials);
        pending.key = str(field(v, 'unikey'));
        qrUrl = `https://music.163.com/login?codekey=${encodeURIComponent(pending.key)}`;
      } else {
        const v = await kugou(credentials, '/v2/qrcode', {
          appid: '1001',
          type: '1',
          plat: '4',
          qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${kugouClient.appid}&`,
          srcappid: '2919',
        });
        pending.key = str(field(v, 'data', 'qrcode'));
        qrUrl = `https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=${encodeURIComponent(pending.key)}`;
      }
      if (!pending.key) throw new Error('LOGIN_FAILED: 无法创建登录二维码');
      pending.image = `data:image/svg+xml;base64,${Buffer.from(await QRCode.toString(qrUrl, { type: 'svg', width: 220 })).toString('base64')}`;
    }
    if (this.generations.get(provider) !== generation || parent.isDestroyed())
      throw new Error('CANCELLED: 登录已取消');
    this.pending.set(provider, pending);
    if (pending.web) {
      const isolated = session.fromPartition(`online-login-${randomUUID()}`, { cache: false });
      const browser = new BrowserWindow({
        parent,
        width: 1000,
        height: 760,
        title: '连接音乐账号',
        autoHideMenuBar: true,
        webPreferences: {
          session: isolated,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      pending.browser = browser;
      pending.session = isolated;
      browser.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      browser.webContents.on('will-navigate', (event, value) => {
        if (!allowedLoginUrl(provider, value)) event.preventDefault();
      });
      browser.webContents.on('will-redirect', (event, value) => {
        if (!allowedLoginUrl(provider, value)) event.preventDefault();
      });
      browser.webContents.on('will-attach-webview', (event) => event.preventDefault());
      isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      const parentClosed = () => {
        void this.cancel(provider, pending.key).catch(console.error);
      };
      parent.once('closed', parentClosed);
      pending.detachParent = () => {
        parent.off('closed', parentClosed);
      };
      try {
        await browser.loadURL(
          provider === 'netease' ? 'https://music.163.com/' : 'https://y.qq.com/',
        );
      } catch (error) {
        await this.cancel(provider, pending.key);
        throw error;
      }
    }
    return {
      key: pending.key,
      image: pending.image,
      expires_at: pending.expires_at,
      status: pending.status,
      web: pending.web,
    };
  }
  private changed(): void {
    for (const window of BrowserWindow.getAllWindows())
      window.webContents.send('local:event', {
        name: 'online-music:account-changed',
        payload: null,
      });
  }
  async check(provider: MusicProvider, key: string): Promise<string> {
    const active = this.pending.get(provider);
    if (!active || active.key !== key) return 'cancelled';
    if (
      active.expires_at < Date.now() / 1000 &&
      !(provider === 'netease' && cookie(active.credentials.cookie, 'MUSIC_U'))
    )
      return 'expired';
    let credentials: Credentials | null;
    if (active.web) {
      if (!active.browser || active.browser.isDestroyed()) return 'cancelled';
      const cookies = await active.session!.cookies.get({
        url: provider === 'netease' ? 'https://music.163.com/' : 'https://y.qq.com/',
      });
      const c = {
        ...active.credentials,
        cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; '),
      };
      if (provider === 'netease') {
        if (!cookie(c.cookie, 'MUSIC_U')) return 'waiting';
        credentials = await neteaseAccount(c);
      } else {
        credentials = qqAccount(c);
        if (!credentials) {
          if (cookie(c.cookie, 'p_skey') && active.status === 'waiting') {
            active.status = 'warmup';
            await active.browser.loadURL('https://y.qq.com/n/ryqq/player');
          }
          return 'waiting';
        }
      }
    } else if (provider === 'netease') {
      if (!cookie(active.credentials.cookie, 'MUSIC_U')) {
        const v = await neteaseQr(active.credentials, key);
        switch (Number(field(v, 'code'))) {
          case 800:
            return 'expired';
          case 801:
            return 'waiting';
          case 802:
            return 'confirm';
          case 803:
            break;
          case 8821:
            // The platform refuses QR login here; only its website can authorize.
            return 'web_required';
          default:
            throw new Error(
              `LOGIN_FAILED: 扫码登录状态请求异常（${str(field(v, 'code'))}），请重试登录确认`,
            );
        }
        if (!cookie(active.credentials.cookie, 'MUSIC_U'))
          throw new Error('LOGIN_FAILED: 平台已确认授权，但未返回登录凭证，请重试登录确认');
      }
      credentials = await neteaseAccount(active.credentials);
    } else {
      const v = await kugou(active.credentials, '/v2/get_userinfo_qrcode', {
        plat: '4',
        appid: kugouClient.appid,
        srcappid: '2919',
        qrcode: key,
        dev: kugouDev(active.credentials),
      });
      const data = field(v, 'data');
      switch (Number(field(data, 'status'))) {
        case 0:
          return 'expired';
        case 2:
          return 'confirm';
        case 4: {
          const id = str(field(data, 'userid'));
          const token = str(field(data, 'token'));
          if (!id || !token) throw new Error('LOGIN_FAILED: 平台没有返回有效登录凭证');
          credentials = {
            ...active.credentials,
            user_id: id,
            nickname: str(field(data, 'nickname')) || str(field(data, 'username')),
            cookie: `userid=${id}; token=${token}; KUGOU_API_MID=${active.credentials.device_id}`,
          };
          break;
        }
        default:
          if (Number(field(v, 'error_code')) !== 0 || field(data, 'status') === null)
            throw new Error('LOGIN_FAILED: 平台请求失败，请稍后重试');
          return 'waiting';
      }
    }
    if (this.pending.get(provider) !== active) return 'cancelled';
    const next = { ...credentials, loginAt: Date.now() };
    await this.persist(() => {
      if (this.pending.get(provider) !== active) throw new Error('CANCELLED: 登录已取消');
      this.credentials[provider] = next;
      this.expired.delete(provider);
      this.checkedAt.delete(provider);
      this.renewedAt.delete(provider);
      this.failureCheckedAt.delete(provider);
    });
    if (this.pending.get(provider) === active) await this.cancel(provider, key);
    this.changed();
    return 'success';
  }
  async disconnect(provider: MusicProvider): Promise<void> {
    await this.cancel(provider);
    await this.persist(() => {
      delete this.credentials[provider];
      this.expired.delete(provider);
      this.checkedAt.delete(provider);
      this.renewedAt.delete(provider);
      this.failureCheckedAt.delete(provider);
    });
    this.changed();
  }
  async close(): Promise<void> {
    this.closing = true;
    this.sessionChecks.abort();
    await Promise.all(providers.map((provider) => this.cancel(provider)));
    await this.persistence;
  }
}
