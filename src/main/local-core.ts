import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { join } from 'node:path';
import type { LocalMethod } from '@shared/local-api.js';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
export class LocalCore {
  private process: ChildProcessWithoutNullStreams | null = null;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private failure: Error | null = null;
  private stopping = false;
  private stderr = '';
  private readonly executable: string;
  private readonly data: string;
  private readonly tools: string;
  private readonly emit: (name: string, payload: unknown) => void;
  private readonly nullAudio: boolean;
  constructor(
    executable: string,
    data: string,
    tools: string,
    emit: (name: string, payload: unknown) => void,
    nullAudio = false,
  ) {
    this.executable = executable;
    this.data = data;
    this.tools = tools;
    this.emit = emit;
    this.nullAudio = nullAudio;
  }

  private start(): ChildProcessWithoutNullStreams {
    if (this.failure) throw this.failure;
    if (this.stopping) throw new Error('Local core is shutting down');
    if (this.process) return this.process;
    const child = spawn(
      this.executable,
      ['--serve', this.data, this.tools, ...(this.nullAudio ? ['--null-audio'] : [])],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.process = child;
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const fail = (error: Error) => {
      if (!this.stopping) this.failure = error;
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      this.pending.clear();
      if (!this.stopping) this.emit('local:unavailable', { message: error.message });
    };
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text: string) => {
      this.stderr = (this.stderr + text).slice(-16384);
    });
    lines.on('line', (line: string) => {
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
      this.process = null;
      if (!this.stopping) fail(new Error(`Native core exited (${code}): ${this.stderr}`));
    });
    return child;
  }

  /** `stream.details` probes loopback online streams and is reachable only from the main process. */
  invoke(
    method: LocalMethod | 'stream.details',
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.start();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timeout =
        method.startsWith('library.') || method.startsWith('file.') ? 30 * 60_000 : 30_000;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Native operation timed out: ${method}`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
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
  return join(root, 'cerise-core.exe');
}
