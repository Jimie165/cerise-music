import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TrackAnalysis } from '@main/automix/planner.js';

export const MODEL_HASHES = {
  'beat_this.onnx': 'bf9885805ce12990bdbf85ebf334eda13ee6323d19b38ea7625897c6611a03bf',
  'mel-filterbank.bin': '1ee975d96f44ccf2c3bfe37825c1c1f0b089f5703c7a12a84b1f0a3bce004533',
  'UVR-MDX-NET-Voc_FT.onnx': '1f902f374ddd851582ff116487dfc3dc7187f0e919aa71bdc8071e9daac7ec53',
} as const;
async function hash(file: string, signal: AbortSignal): Promise<string> {
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(file, { signal })) digest.update(bytes as Buffer);
  return digest.digest('hex');
}
const ANALYSIS_VERSION = 8;
/** Enough bars to count phrases. The beat model reads 29.76 s at a time; the head fits in three. */
const WINDOW_SECONDS = { head: 88, tail: 100 };
/** Vocals cost far more to analyze, so they cover only the edge where tracks are mixed. The next
 * track may take over as late as its first chorus. */
const VOICE_SECONDS = { head: 64, tail: 40 };
/** An ending is counted from the first bar of its song, except in very long recordings. */
const MAX_COUNTED_SECONDS = 900;
function validate(value: unknown): TrackAnalysis {
  const a = value as TrackAnalysis;
  if (
    !a ||
    a.version !== ANALYSIS_VERSION ||
    !Number.isFinite(a.start) ||
    !Number.isFinite(a.end) ||
    a.valid_start < a.start ||
    a.valid_end > a.end ||
    a.valid_start >= a.valid_end ||
    !Array.isArray(a.beats) ||
    !Array.isArray(a.downbeats) ||
    !Array.isArray(a.anchors) ||
    !Array.isArray(a.rms) ||
    !Array.isArray(a.low_rms) ||
    !Array.isArray(a.chroma) ||
    !Array.isArray(a.pulse) ||
    !Array.isArray(a.vocal_ratio) ||
    a.rms.length !== a.vocal_ratio.length ||
    a.rms.length !== a.pulse.length ||
    a.rms.length !== a.low_rms.length ||
    a.rms.length < Math.floor((a.end - a.start) * 10) - 1 ||
    a.rms.some((value) => !Number.isFinite(value) || value < 0) ||
    a.low_rms.some((value) => !Number.isFinite(value) || value < 0) ||
    a.chroma.length < Math.floor(a.end - a.start) ||
    a.chroma.some(
      (row) =>
        !Array.isArray(row) ||
        row.length !== 12 ||
        row.some((value) => !Number.isFinite(value) || value < 0 || value > 1.001),
    ) ||
    a.vocal_ratio.some((value) => !Number.isFinite(value) || value < 0 || value > 1) ||
    !(a.voice_start >= a.start && a.voice_end > a.voice_start && a.voice_end <= a.end) ||
    a.pulse.some((value) => !Number.isFinite(value) || value < 0 || value > 1) ||
    [...a.beats, ...a.downbeats].some(
      (beat) =>
        !Number.isFinite(beat.time) ||
        beat.time < 0 ||
        beat.time > a.end ||
        !Number.isFinite(beat.probability) ||
        beat.probability < 0 ||
        beat.probability > 1,
    ) ||
    a.anchors.some(
      (anchor) =>
        !Number.isFinite(anchor.time) ||
        anchor.time < a.valid_start ||
        anchor.time > a.valid_end ||
        !Number.isFinite(anchor.novelty),
    )
  )
    throw new Error('无效自动混音分析结果');
  return a;
}

/** An idle worker exits after this long; the next analysis loads the models again. */
const IDLE_MS = 30_000;
const MAX_REPLY_LENGTH = 4 * 1024 * 1024;
interface Worker {
  child: ChildProcessWithoutNullStreams;
  reply: ((line: string) => void) | null;
  fail: ((error: Error) => void) | null;
  idle?: NodeJS.Timeout;
}

export class MixAnalyzer {
  private jobs = Promise.resolve();
  private worker: Worker | null = null;
  private validatedModels: Promise<void> | null = null;
  private readonly executable: string;
  private readonly models: string;
  private readonly directory: string;
  constructor(executable: string, models: string, directory: string) {
    this.executable = executable;
    this.models = models;
    this.directory = directory;
  }
  /** One request at a time, through `jobs`; the worker keeps its model sessions between them. */
  private request(
    file: string,
    start: number,
    length: number,
    role: 'head' | 'tail',
    signal: AbortSignal,
  ) {
    const worker = (this.worker ??= this.spawn());
    clearTimeout(worker.idle);
    return new Promise<TrackAnalysis>((resolve, reject) => {
      // A worker being retired takes no further requests; the next one starts a fresh worker.
      const retire = () => {
        if (this.worker === worker) this.worker = null;
      };
      const abort = () => {
        // The inference cannot be interrupted.
        settle();
        retire();
        worker.child.kill();
        reject(signal.reason as Error);
      };
      signal.addEventListener('abort', abort, { once: true });
      const settle = () => {
        signal.removeEventListener('abort', abort);
        worker.reply = worker.fail = null;
      };
      worker.reply = (line) => {
        settle();
        try {
          const reply = JSON.parse(line) as unknown;
          if (!reply || typeof reply !== 'object') throw new Error('无效自动混音进程回包');
          if ('error' in reply && typeof reply.error === 'string') {
            reject(new Error(`音频分析失败：${reply.error}`));
          } else if ('result' in reply) {
            resolve(validate(reply.result));
          } else {
            throw new Error('无效自动混音进程回包');
          }
        } catch (error) {
          retire();
          worker.child.kill();
          reject(new Error('无法读取自动混音进程回包', { cause: error }));
          return;
        }
        worker.idle = setTimeout(() => {
          retire();
          worker.child.stdin.end();
        }, IDLE_MS).unref();
      };
      worker.fail = (error) => {
        settle();
        reject(error);
      };
      const voice = Math.min(VOICE_SECONDS[role], length);
      const request = {
        file,
        start,
        seconds: length,
        voice_start: role === 'head' ? start : start + length - voice,
        voice_seconds: voice,
        beats_start: role === 'tail' && start + length <= MAX_COUNTED_SECONDS ? 0 : start,
      };
      worker.child.stdin.write(`${JSON.stringify(request)}\n`);
    });
  }
  private spawn(): Worker {
    const child = spawn(this.executable, [this.models], { windowsHide: true });
    const worker: Worker = { child, reply: null, fail: null };
    let message = '';
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (!worker.reply) return;
      const end = chunk.indexOf('\n');
      output += end === -1 ? chunk : chunk.slice(0, end);
      if (output.length > MAX_REPLY_LENGTH) {
        if (this.worker === worker) this.worker = null;
        worker.fail?.(new Error('自动混音进程回包过长'));
        child.kill();
      } else if (end !== -1) {
        const line = output;
        output = '';
        worker.reply(line);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      message = (message + chunk).slice(-4000);
      if (chunk.trim()) console.warn('[automix]', chunk.trim());
    });
    // A failed write surfaces as the process exiting.
    child.stdin.on('error', () => {});
    let failure: Error | undefined;
    child.on('error', (error) => {
      failure = error;
    });
    child.on('close', (code) => {
      if (this.worker === worker) this.worker = null;
      clearTimeout(worker.idle);
      worker.fail?.(failure ?? new Error(`音频分析进程退出：${message || code}`));
    });
    return worker;
  }
  /** `ready` holds back inference only; a cached result returns at once. */
  analyze(
    file: string,
    duration: number,
    role: 'head' | 'tail',
    signal: AbortSignal,
    ready: Promise<void>,
  ): Promise<TrackAnalysis> {
    const task = this.jobs.then(async () => {
      signal.throwIfAborted();
      if (!Number.isFinite(duration) || duration < 12) throw new Error('缺少有效歌曲时长');
      const before = await stat(file);
      const fingerprint = await hash(file, signal);
      const length = Math.min(WINDOW_SECONDS[role], duration),
        start = role === 'head' ? 0 : Math.max(0, duration - length);
      const key = createHash('sha256')
        .update(JSON.stringify([ANALYSIS_VERSION, MODEL_HASHES, fingerprint, role, start, length]))
        .digest('hex');
      await mkdir(this.directory, { recursive: true });
      const cache = join(this.directory, `${key}.json`);
      try {
        return validate(JSON.parse(await readFile(cache, 'utf8')));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      // A cancelled request leaves at once instead of holding the queue for the wait. An abort
      // during the cache read has already fired, so it is checked before listening.
      signal.throwIfAborted();
      let leave!: () => void;
      const aborted = new Promise<void>((resolve) => {
        leave = resolve;
      });
      signal.addEventListener('abort', leave, { once: true });
      await Promise.race([ready, aborted]).finally(() =>
        signal.removeEventListener('abort', leave),
      );
      signal.throwIfAborted();
      this.validatedModels ??= Promise.all(
        Object.entries(MODEL_HASHES).map(async ([name, expected]) => {
          if ((await hash(join(this.models, name), new AbortController().signal)) !== expected)
            throw new Error(`混音模型校验失败：${name}`);
        }),
      ).then(() => {});
      await this.validatedModels;
      signal.throwIfAborted();
      const analysis = await this.request(file, start, length, role, signal);
      signal.throwIfAborted();
      const after = await stat(file);
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs)
        throw new Error('分析期间音源发生变化');
      const temporary = `${cache}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(analysis));
      await rename(temporary, cache);
      return analysis;
    });
    this.jobs = task.then(
      () => {},
      () => {},
    );
    return task;
  }
}
