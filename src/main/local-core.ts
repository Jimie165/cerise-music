import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { join } from 'node:path';
import type { InternalLocalMethod, LocalMethod } from '@shared/local-api.js';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
// A core that fails this often in this window keeps failing (e.g. on its database), so it is
// left down instead of being restarted again.
const crashLimit = 3;
const crashWindowMs = 60_000;
type Core = ChildProcessByStdio<Writable, null, Readable>;
export class LocalCore {
  private process: Core | null = null;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private failure: Error | null = null;
  private crashes: number[] = [];
  private stopping = false;
  private stderr = '';
  private readonly audioSettings = new Map<LocalMethod, Record<string, unknown>>();
  private readonly executable: string;
  private readonly data: string;
  private readonly emit: (name: string, payload: unknown) => void;
  private readonly nullAudio: boolean;
  constructor(
    executable: string,
    data: string,
    emit: (name: string, payload: unknown) => void,
    nullAudio = false,
  ) {
    this.executable = executable;
    this.data = data;
    this.emit = emit;
    this.nullAudio = nullAudio;
  }

  /** Whether volume balance is on, as last set; restored with the other settings on restart. */
  get volumeBalance(): boolean {
    return this.audioSettings.get('audio.setVolumeBalance')?.['enabled'] === true;
  }

  private start(): Core {
    if (this.failure) throw this.failure;
    if (this.stopping) throw new Error('Local core is shutting down');
    if (this.process) return this.process;
    const child = spawn(
      this.executable,
      ['--serve', this.data, ...(this.nullAudio ? ['--null-audio'] : [])],
      // Responses arrive on fd 3; stdout only collects diagnostics from system media components.
      { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe', 'pipe'] },
    ) as Core;
    this.process = child;
    this.stderr = '';
    const lines = createInterface({ input: child.stdio[3] as Readable, crlfDelay: Infinity });
    // One failure can surface several ways (a fatal message, then the exit); handle it once.
    let failed = false;
    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      // The next request starts a fresh core, so a crash costs the requests in flight only.
      if (this.process === child) this.process = null;
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      this.pending.clear();
      if (this.stopping) return;
      const now = Date.now();
      this.crashes = [...this.crashes.filter((time) => now - time < crashWindowMs), now];
      const restarting = this.crashes.length < crashLimit;
      if (!restarting) this.failure = error;
      console.error(`[local-core] ${restarting ? 'restarting after' : 'giving up after'}`, error);
      this.emit('local:unavailable', { message: error.message, restarting });
    };
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text: string) => {
      this.stderr = (this.stderr + text).slice(-16384);
    });
    lines.on('line', (line: string) => {
      if (failed) return;
      try {
        const message = JSON.parse(line) as Record<string, unknown>;
        if (typeof message['fatal'] === 'string') {
          fail(new Error(message['fatal']));
          child.kill();
          return;
        }
        if (typeof message['event'] === 'string') {
          this.emit(message['event'], message['payload']);
          return;
        }
        if (typeof message['id'] !== 'number' || typeof message['ok'] !== 'boolean')
          throw new Error('Malformed native response');
        const pending = this.pending.get(message['id']);
        if (!pending) return; // Timed-out requests cannot settle a later request.
        clearTimeout(pending.timer);
        this.pending.delete(message['id']);
        if (message['ok']) pending.resolve(message['value']);
        else {
          const error = message['error'] as { code?: string; message?: string } | undefined;
          pending.reject(
            new Error(
              `${error?.code ?? 'PROTOCOL'}: ${error?.message ?? 'Native operation failed'}`,
            ),
          );
        }
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
        child.kill();
      }
    });
    child.on('error', fail);
    child.stdin.on('error', (error) => {
      if (!this.stopping) fail(error);
    });
    child.on('close', (code) => {
      lines.close();
      if (this.process === child) this.process = null;
      if (!this.stopping) fail(new Error(`Native core exited (${code}): ${this.stderr}`));
    });
    for (const [method, args] of this.audioSettings)
      void this.invoke(method, args).catch((error: unknown) =>
        console.error('Failed to restore audio settings', error),
      );
    return child;
  }

  invoke(
    method: LocalMethod | InternalLocalMethod,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    let child: Core;
    try {
      child = this.start();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      // A measurement is answered when done, behind any others queued before it.
      const timeout =
        method.startsWith('library.') || method.startsWith('file.') || method === 'loudness.measure'
          ? 30 * 60_000
          : 30_000;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Native operation timed out: ${method}`));
      }, timeout);
      this.pending.set(id, {
        resolve: (value) => {
          if (
            method === 'audio.setVolume' ||
            method === 'audio.setVolumeBalance' ||
            method === 'audio.setOutput' ||
            method === 'audio.setReactive' ||
            method === 'audio.setCrossfade' ||
            method === 'audio.setAutoMix'
          )
            this.audioSettings.set(method, { ...args });
          resolve(value);
        },
        reject,
        timer,
      });
      child.stdin.write(`${JSON.stringify({ id, method, args })}\n`, (error) => {
        if (error) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  async close(): Promise<void> {
    this.stopping = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Local core is shutting down'));
    }
    this.pending.clear();
    const child = this.process;
    if (!child) return;
    const closed = once(child, 'close');
    child.stdin.end(`${JSON.stringify({ id: ++this.nextId, method: 'shutdown' })}\n`);
    const timer = setTimeout(() => child.kill(), 5000);
    try {
      await closed;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function localExecutable(root: string): string {
  return join(root, `cerise-core${process.platform === 'win32' ? '.exe' : ''}`);
}
