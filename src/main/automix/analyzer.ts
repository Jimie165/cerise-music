import { spawn } from 'node:child_process';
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
function validate(value: unknown): TrackAnalysis {
  const a = value as TrackAnalysis;
  if (
    !a ||
    a.version !== 2 ||
    !Number.isFinite(a.start) ||
    !Number.isFinite(a.end) ||
    a.valid_start < a.start ||
    a.valid_end > a.end ||
    a.valid_start >= a.valid_end ||
    !Array.isArray(a.beats) ||
    !Array.isArray(a.downbeats) ||
    !Array.isArray(a.anchors) ||
    !Array.isArray(a.rms) ||
    !Array.isArray(a.pulse) ||
    !Array.isArray(a.vocal_ratio) ||
    a.rms.length !== a.vocal_ratio.length ||
    a.rms.length !== a.pulse.length ||
    a.rms.length < Math.floor((a.end - a.start) * 10) - 1 ||
    a.rms.some((value) => !Number.isFinite(value) || value < 0) ||
    a.vocal_ratio.some((value) => !Number.isFinite(value) || value < 0 || value > 1) ||
    a.pulse.some((value) => !Number.isFinite(value) || value < 0 || value > 1) ||
    [...a.beats, ...a.downbeats].some(
      (beat) =>
        !Number.isFinite(beat.time) ||
        beat.time < a.start ||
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

export class MixAnalyzer {
  private jobs = Promise.resolve();
  private validatedModels: Promise<void> | null = null;
  private readonly executable: string;
  private readonly models: string;
  private readonly directory: string;
  constructor(executable: string, models: string, directory: string) {
    this.executable = executable;
    this.models = models;
    this.directory = directory;
  }
  analyze(
    file: string,
    duration: number,
    role: 'head' | 'tail',
    signal: AbortSignal,
  ): Promise<TrackAnalysis> {
    const task = this.jobs.then(async () => {
      signal.throwIfAborted();
      if (!Number.isFinite(duration) || duration < 12) throw new Error('缺少有效歌曲时长');
      const before = await stat(file);
      const fingerprint = await hash(file, signal);
      const length = Math.min(50, duration),
        start = role === 'head' ? 0 : Math.max(0, duration - length);
      const key = createHash('sha256')
        .update(JSON.stringify([2, MODEL_HASHES, fingerprint, start, length]))
        .digest('hex');
      await mkdir(this.directory, { recursive: true });
      const cache = join(this.directory, `${key}.json`);
      try {
        return validate(JSON.parse(await readFile(cache, 'utf8')));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      signal.throwIfAborted();
      this.validatedModels ??= Promise.all(
        Object.entries(MODEL_HASHES).map(async ([name, expected]) => {
          if ((await hash(join(this.models, name), new AbortController().signal)) !== expected)
            throw new Error(`混音模型校验失败：${name}`);
        }),
      ).then(() => {});
      await this.validatedModels;
      signal.throwIfAborted();
      const output = await new Promise<string>((resolve, reject) => {
        const child = spawn(this.executable, [file, this.models, String(start), String(length)], {
          windowsHide: true,
          signal,
        });
        let result = '',
          message = '';
        let failure: Error | undefined;
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
          result += chunk;
          if (result.length > 4 * 1024 * 1024) child.kill();
        });
        child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
          message = (message + chunk).slice(-4000);
        });
        child.on('error', (error) => {
          failure = error;
        });
        child.on('close', (code) => {
          if (failure) return reject(failure);
          if (code !== 0) return reject(new Error(`音频分析失败：${message || code}`));
          if (message.trim()) console.warn('[automix]', message.trim());
          resolve(result);
        });
      });
      signal.throwIfAborted();
      const after = await stat(file);
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs)
        throw new Error('分析期间音源发生变化');
      const analysis = validate(JSON.parse(output));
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
