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

/** macOS only installs updates of signed apps, so there the user downloads them from GitHub. */
async function checkMacRelease(): Promise<UpdateCheckResult> {
  const response = await fetch(
    'https://api.github.com/repos/Jimie165/cerise-music/releases/latest',
  );
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  const release = (await response.json()) as { tag_name: string; assets: { name: string }[] };
  const latestVersion = release.tag_name.replace(/^v/, '');
  return {
    latestVersion,
    updateAvailable:
      release.assets.some(({ name }) => name.endsWith('.dmg')) &&
      latestVersion.localeCompare(app.getVersion(), 'en', { numeric: true }) > 0,
  };
}

export async function checkForUpdate(): Promise<UpdateCheckResult> {
  if (process.platform === 'darwin') return checkMacRelease();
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
