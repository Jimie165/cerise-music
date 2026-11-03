import { app, BrowserWindow, dialog, ipcMain, net, protocol } from 'electron';
import { watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { copyFile, mkdir, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { LOCAL_METHODS } from '@shared/local-api.js';
import type { FileDialogOptions, LocalMethod } from '@shared/local-api.js';
import { LocalCore, localExecutable } from '@main/local-core.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cerise-resource',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
const images = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
export interface LocalBackend {
  close(): Promise<void>;
}
export async function setupLocalBackend(): Promise<LocalBackend> {
  const data = join(app.getPath('userData'), 'local-music');
  await mkdir(data, { recursive: true });
  const dataRoot = await realpath(data);
  const selected = new Set<string>();
  const resources = new Map<string, string>();
  const resourceKeys = new Map<string, string>();
  const native = app.isPackaged
    ? join(process.resourcesPath, 'native')
    : join(app.getAppPath(), 'build/native/release');
  const tools = app.isPackaged
    ? join(process.resourcesPath, 'media-tools')
    : join(app.getAppPath(), 'build/runtime');
  const built = localExecutable(native);
  // In development the core runs from a copy, so the linker can replace the built binary.
  const executable = app.isPackaged ? built : join(native, 'cerise-core.dev.exe');
  const createCore = () =>
    new LocalCore(executable, data, tools, (name, payload) => {
      for (const window of BrowserWindow.getAllWindows())
        window.webContents.send('local:event', { name, payload });
    });
  if (!app.isPackaged) await copyFile(built, executable);
  let core = createCore();
  let closed = false;
  let restart = Promise.resolve();
  let watcher: FSWatcher | null = null;
  if (!app.isPackaged) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    watcher = watch(native, (_event, file) => {
      if (file !== basename(built)) return;
      if (timer) clearTimeout(timer);
      // Wait for the linker to finish writing before copying the new binary.
      timer = setTimeout(() => {
        restart = restart
          .then(async () => {
            if (closed) return;
            await core.close();
            await copyFile(built, executable);
            core = createCore();
            console.log('[local-core] restarted with the rebuilt binary');
            for (const window of BrowserWindow.getAllWindows()) window.webContents.reload();
          })
          .catch(console.error);
      }, 500);
    });
  }
  const allowed = new Set<string>(LOCAL_METHODS);
  const sender = (event: Electron.IpcMainInvokeEvent) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted frame');
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('Unknown desktop window');
    return window;
  };
  ipcMain.handle('local:invoke', async (event, method: string, args: Record<string, unknown>) => {
    sender(event);
    if (!allowed.has(method) || typeof args !== 'object' || args === null || Array.isArray(args))
      throw new Error('Invalid local request');
    if (method === 'file.readText' || method === 'library.importLegacy') {
      if (typeof args['path'] !== 'string' || !selected.has(await realpath(args['path'])))
        throw new Error('Choose this file using the file dialog first');
    }
    return core.invoke(method as LocalMethod, args);
  });
  ipcMain.handle('local:dialog', async (event, options: FileDialogOptions = {}) => {
    const window = sender(event);
    if (typeof options !== 'object' || options === null) throw new Error('Invalid dialog options');
    const result = await dialog.showOpenDialog(window, {
      title: options.title ?? (options.directory ? '选择音乐文件夹' : '打开文件'),
      properties: [
        options.directory ? 'openDirectory' : 'openFile',
        ...(options.multiple ? ['multiSelections' as const] : []),
      ],
      ...(options.filters ? { filters: options.filters } : {}),
    });
    if (result.canceled || !result.filePaths.length) return null;
    for (const file of result.filePaths) selected.add(await realpath(file));
    return options.multiple ? result.filePaths : result.filePaths[0];
  });
  ipcMain.handle('local:directories', (event) => {
    sender(event);
    return { data, cache: data };
  });
  ipcMain.handle('local:resource', async (event, file: string) => {
    sender(event);
    if (typeof file !== 'string' || !file || file.includes('://'))
      throw new Error('Invalid local resource path');
    const resolved = await realpath(isAbsolute(file) ? file : join(data, file));
    const inside = relative(dataRoot, resolved);
    const isManaged = inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
    if (!images.has(extname(resolved).toLowerCase()) || (!isManaged && !selected.has(resolved)))
      throw new Error(`Image access denied: ${basename(file)}`);
    let key = resourceKeys.get(resolved);
    if (!key) {
      key = randomUUID();
      resourceKeys.set(resolved, key);
      resources.set(key, resolved);
    }
    return `cerise-resource://local/${key}`;
  });
  protocol.handle('cerise-resource', async (request) => {
    const url = new URL(request.url);
    const file = url.hostname === 'local' ? resources.get(url.pathname.slice(1)) : undefined;
    if (!file) return new Response('Not found', { status: 404 });
    // 背景与主题取色需要读取封面像素，渲染进程跨源访问时必须带 CORS 头。
    const response = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(response.body, { status: response.status, headers });
  });
  return {
    async close() {
      closed = true;
      watcher?.close();
      await restart;
      await core.close();
    },
  };
}
