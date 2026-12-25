import { app, BrowserWindow } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateCheckResult } from '@shared/desktop-api.js';

const { autoUpdater } = electronUpdater;
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.on('download-progress', ({ percent }) => {
  for (const window of BrowserWindow.getAllWindows())
    window.webContents.send('update:progress', percent);
});

export async function checkForUpdate(): Promise<UpdateCheckResult> {
  const result = await autoUpdater.checkForUpdates();
  if (!result) throw new Error('Updates are only available in the packaged app');
  return { latestVersion: result.updateInfo.version, updateAvailable: result.isUpdateAvailable };
}

export async function downloadUpdate(): Promise<void> {
  await autoUpdater.downloadUpdate();
}

export function installUpdate(): void {
  // The installer kills what still runs from the install folder, so it starts once the backends have closed.
  app.once('quit', () => autoUpdater.quitAndInstall(true, true));
  app.quit();
}
