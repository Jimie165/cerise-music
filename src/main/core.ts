import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { app } from 'electron';
import type { CoreProbe, CoreResult } from '@shared/playback.js';

// A native sidecar keeps decoding, scanning and network waits off Electron's main thread.
export function probeCore(): Promise<CoreResult<CoreProbe>> {
  const executable = join(
    app.isPackaged ? process.resourcesPath : app.getAppPath(),
    app.isPackaged ? 'native' : 'build/native/release',
    process.platform === 'win32' ? 'cerise-core.exe' : 'cerise-core',
  );
  return new Promise((resolve) => {
    execFile(
      executable,
      ['--probe'],
      { windowsHide: true, timeout: 5000, maxBuffer: 65536 },
      (error, stdout) => {
        if (error) {
          resolve({ ok: false, error: { code: 'UNAVAILABLE', message: error.message } });
          return;
        }
        try {
          const value = JSON.parse(stdout) as CoreProbe;
          if (
            value.protocolVersion !== 1 ||
            value.engine !== 'cerise-core' ||
            value.snapshot.status !== 'idle'
          ) {
            throw new Error('Unsupported native core handshake');
          }
          resolve({ ok: true, value });
        } catch (error) {
          resolve({ ok: false, error: { code: 'PROTOCOL', message: String(error) } });
        }
      },
    );
  });
}
