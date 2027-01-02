import type { FileDialogOptions, LocalEvent, LocalMethod } from '@shared/local-api.js';
import { contextBridge, ipcRenderer } from 'electron';
import type { AppMenuCommand, AppMenuItem, DesktopApi, Rectangle } from '@shared/desktop-api.js';
import type { CoverThumbnailSize } from '@shared/online-artwork.js';

const api = {
  online: {
    catalog: (method, provider, value, page) =>
      ipcRenderer.invoke('online:catalog', method, provider, value, page),
    allTracks: (provider, id, expectedCount) =>
      ipcRenderer.invoke('online:all-tracks', provider, id, expectedCount),
    prefetch: (track, quality, autoSwitchSource, preferDolbyAtmos) =>
      ipcRenderer.invoke('online:prefetch', track, quality, autoSwitchSource, preferDolbyAtmos),
    cover: (url, cacheOnly) => ipcRenderer.invoke('online:cover', url, cacheOnly),
    videoCover: (provider, songId, albumId, shape) =>
      ipcRenderer.invoke('online:video-cover', provider, songId, albumId, shape),
    searchLyrics: (keyword, provider, githubFallback) =>
      ipcRenderer.invoke('online:search-lyrics', keyword, provider, githubFallback),
    fetchLyrics: (candidate, githubFallback) =>
      ipcRenderer.invoke('online:fetch-lyrics', candidate, githubFallback),
    accounts: () => ipcRenderer.invoke('online:accounts'),
    login: (provider, web) => ipcRenderer.invoke('online:login', provider, web),
    checkLogin: (provider, key) => ipcRenderer.invoke('online:check-login', provider, key),
    cancelLogin: (provider, key) => ipcRenderer.invoke('online:cancel-login', provider, key),
    disconnect: (provider) => ipcRenderer.invoke('online:disconnect', provider),
  },
  local: {
    invoke: (method: LocalMethod, args: Record<string, unknown>) =>
      ipcRenderer.invoke('local:invoke', method, args),
    openDialog: (options: FileDialogOptions) => ipcRenderer.invoke('local:dialog', options),
    directories: () => ipcRenderer.invoke('local:directories'),
    resourceUrl: (path: string, thumbnail?: CoverThumbnailSize) =>
      ipcRenderer.invoke('local:resource', path, thumbnail),
    onEvent: (callback: (event: LocalEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, event: LocalEvent): void =>
        callback(event);
      ipcRenderer.on('local:event', listener);
      return () => {
        ipcRenderer.removeListener('local:event', listener);
      };
    },
  },
  windowControls: {
    setBackgroundPlaybackSync: (enabled: boolean) =>
      ipcRenderer.invoke('window:background-playback-sync', enabled),
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    onMaximizedChange: (callback: (maximized: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, maximized: boolean): void =>
        callback(maximized);
      ipcRenderer.on('window:maximized-changed', listener);
      return () => {
        ipcRenderer.removeListener('window:maximized-changed', listener);
      };
    },
    isFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
    setFullscreen: (fullscreen: boolean) => ipcRenderer.invoke('window:set-fullscreen', fullscreen),
    setButtonsVisible: (visible: boolean) =>
      ipcRenderer.invoke('window:set-buttons-visible', visible),
    isPointerOverButtons: () => ipcRenderer.invoke('window:is-pointer-over-buttons'),
    onFullscreenChange: (callback: (fullscreen: boolean) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, fullscreen: boolean): void =>
        callback(fullscreen);
      ipcRenderer.on('window:fullscreen-changed', listener);
      return () => {
        ipcRenderer.removeListener('window:fullscreen-changed', listener);
      };
    },
  },
  menu: {
    set: (items: AppMenuItem[]) => ipcRenderer.invoke('menu:set', items),
    onCommand: (callback: (command: AppMenuCommand) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, command: AppMenuCommand): void =>
        callback(command);
      ipcRenderer.on('menu:command', listener);
      return () => {
        ipcRenderer.removeListener('menu:command', listener);
      };
    },
  },
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onProgress: (callback: (percent: number) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, percent: number): void =>
        callback(percent);
      ipcRenderer.on('update:progress', listener);
      return () => {
        ipcRenderer.removeListener('update:progress', listener);
      };
    },
  },
  sampleLuminance: (rects: Rectangle[]) => ipcRenderer.invoke('window:sample-luminance', rects),
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
} satisfies DesktopApi;

contextBridge.exposeInMainWorld('cerise', api);
