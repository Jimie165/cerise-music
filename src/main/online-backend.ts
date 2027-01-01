import { allTracks, catalog } from '@main/online/catalog.js';
import type { CatalogResults } from '@shared/music-catalog.js';
import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OnlineAccounts, musicProvider } from '@main/online/accounts.js';
import { fetchLyrics, searchLyrics } from '@main/online/lyrics.js';
import type { OnlineLyricsCandidate } from '@shared/online-api.js';
export async function setupOnlineBackend(): Promise<OnlineAccounts> {
  const accounts = new OnlineAccounts(join(app.getPath('userData'), 'online-accounts.bin'));
  await accounts.load();
  const sender = (event: Electron.IpcMainInvokeEvent): BrowserWindow => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (
      event.senderFrame !== event.sender.mainFrame ||
      !window ||
      event.sender.getURL() !==
        (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']
          ? new URL(process.env['ELECTRON_RENDERER_URL']).href
          : pathToFileURL(join(app.getAppPath(), 'out/renderer/index.html')).href)
    )
      throw new Error('Untrusted online request');
    return window;
  };
  const key = (value: unknown): string => {
    if (typeof value !== 'string' || !value || value.length > 500) throw new Error('无效登录标识');
    return value;
  };
  ipcMain.handle(
    'online:search-lyrics',
    (event, keyword: string, provider: string, githubFallback: unknown) => {
      sender(event);
      return searchLyrics(keyword, provider, githubFallback === true);
    },
  );
  ipcMain.handle(
    'online:fetch-lyrics',
    (event, candidate: OnlineLyricsCandidate, githubFallback: unknown) => {
      sender(event);
      return fetchLyrics(candidate, githubFallback === true);
    },
  );
  ipcMain.handle(
    'online:catalog',
    async (event, method: keyof CatalogResults, provider: unknown, value: string, page: number) => {
      sender(event);
      if (
        ![
          'search',
          'dailySongs',
          'personalFm',
          'stationPreview',
          'radioNext',
          'recommendedCollections',
          'newReleases',
          'homeRecommendations',
          'followedArtists',
          'similarSongs',
          'similarArtists',
          'similarPlaylists',
          'personalSongGenres',
          'personalArtistCover',
          'personalAlbumGenres',
          'searchArtists',
          'searchAlbums',
          'searchPlaylists',
          'playlists',
          'tracks',
          'album',
          'artist',
          'artistSongs',
          'artistAlbums',
        ].includes(method)
      )
        throw new Error('无效在线查询');
      const p = musicProvider(provider);
      return accounts.withSession(p, (credentials) => catalog(method, p, value, page, credentials));
    },
  );
  ipcMain.handle(
    'online:all-tracks',
    async (event, provider: unknown, id: unknown, expectedCount: unknown) => {
      sender(event);
      if (typeof id !== 'string') throw new Error('无效的歌单参数');
      const p = musicProvider(provider);
      return accounts.withSession(p, (credentials) =>
        allTracks(
          p,
          id,
          Number.isSafeInteger(expectedCount) ? (expectedCount as number) : undefined,
          credentials,
        ),
      );
    },
  );
  ipcMain.handle('online:accounts', (event) => {
    sender(event);
    return accounts.accounts();
  });
  ipcMain.handle('online:login', (event, provider: unknown, web: unknown) => {
    const parent = sender(event);
    if (typeof web !== 'boolean') throw new Error('无效登录方式');
    return accounts.login(musicProvider(provider), web, parent);
  });
  ipcMain.handle('online:check-login', (event, provider: unknown, value: unknown) => {
    sender(event);
    return accounts.check(musicProvider(provider), key(value));
  });
  ipcMain.handle('online:cancel-login', (event, provider: unknown, value: unknown) => {
    sender(event);
    return accounts.cancel(musicProvider(provider), value === undefined ? undefined : key(value));
  });
  ipcMain.handle('online:disconnect', (event, provider: unknown) => {
    sender(event);
    return accounts.disconnect(musicProvider(provider));
  });
  return accounts;
}
