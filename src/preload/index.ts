import type { FileDialogOptions, LocalEvent, LocalMethod } from '@shared/local-api.js';
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi, Rectangle } from '@shared/desktop-api.js';

const api = {
  local: {
    invoke: (method: LocalMethod, args: Record<string, unknown>) =>
      ipcRenderer.invoke('local:invoke', method, args),
    openDialog: (options: FileDialogOptions) => ipcRenderer.invoke('local:dialog', options),
    directories: () => ipcRenderer.invoke('local:directories'),
    resourceUrl: (path: string) => ipcRenderer.invoke('local:resource', path),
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
  },
  sampleLuminance: (rects: Rectangle[]) => ipcRenderer.invoke('window:sample-luminance', rects),
  probeCore: () => ipcRenderer.invoke('core:probe'),
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
} satisfies DesktopApi;

contextBridge.exposeInMainWorld('cerise', api);
