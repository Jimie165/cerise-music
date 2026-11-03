import { contextBridge } from 'electron';
import type { DesktopApi } from '@shared/desktop-api.js';

const api = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
} satisfies DesktopApi;

contextBridge.exposeInMainWorld('cerise', api);
