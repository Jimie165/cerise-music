import { app, crashReporter } from 'electron';
import type { WebContents } from 'electron';
import { appendFileSync } from 'node:fs';
import { freemem, release } from 'node:os';
import { join } from 'node:path';

const maxMessages = 40;
const messages: string[] = [];

function record(title: string, details: object): void {
  const entry = [
    `==== ${new Date().toISOString()} ${title}`,
    JSON.stringify({
      ...details,
      version: app.getVersion(),
      electron: process.versions.electron,
      os: release(),
      uptimeSeconds: Math.round(process.uptime()),
      freeMemoryMB: Math.round(freemem() / 1024 ** 2),
      gpu: app.isReady() ? app.getGPUFeatureStatus() : undefined,
      dumps: app.getPath('crashDumps'),
    }),
    ...messages,
  ].join('\n');
  console.error(entry);
  try {
    appendFileSync(join(app.getPath('userData'), 'crash.log'), `${entry}\n\n`);
  } catch (error) {
    console.error('Unable to write the crash log:', error);
  }
}

const describeExit = ({ exitCode, ...details }: { exitCode: number }) => ({
  ...details,
  // Windows reports exception codes such as 0xc0000005 as negative numbers.
  exitCode: `${exitCode} (0x${(exitCode >>> 0).toString(16)})`,
});

/** Logs why a process died to crash.log and keeps its minidump on this computer. */
export function setupCrashLog(): void {
  crashReporter.start({ uploadToServer: false });
  process.on('uncaughtExceptionMonitor', (error) =>
    record('Main process error', { error: error.stack ?? String(error) }),
  );
  app.on('render-process-gone', (_event, _contents, details) => {
    if (details.reason !== 'clean-exit') record('Renderer process gone', describeExit(details));
  });
  app.on('child-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') record('Child process gone', describeExit(details));
  });
}

/** Keeps the window's latest console messages, which a crash record ends with. */
export function rememberMessages(contents: WebContents): void {
  contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    const source = level === 'debug' ? '' : ` (${sourceId}:${lineNumber})`;
    messages.push(`${new Date().toISOString()} ${level} ${message.slice(0, 1000)}${source}`);
    if (messages.length > maxMessages) messages.shift();
  });
  contents.on('unresponsive', () => record('Window unresponsive', {}));
}
