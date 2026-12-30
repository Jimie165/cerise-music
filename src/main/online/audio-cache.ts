import { createHash, randomUUID } from 'node:crypto';
import {
  type FileHandle,
  access,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  stat,
  statfs,
  unlink,
  readFile,
  writeFile,
  utimes,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import type { OnlineStream } from '@main/online/audio.js';

/** A drive that is gone or asleep can take far longer to answer; playback does not wait for it. */
export const CACHE_WAIT_MS = 1500;
/** Metadata and file system overhead beside the song itself. */
const SPACE_MARGIN = 1024 ** 2;

export interface PendingAudio {
  handle: FileHandle | null;
  written: number;
}

/** The song that others give way to. */
interface Saving {
  /** The version it replaces, which neither counts nor gives way. */
  replacing: string | undefined;
  signal: AbortSignal;
  /** Removing the first song commits to publishing this one, which can no longer be cancelled. */
  downloaded: boolean;
}

export interface QualityCheck {
  at: number;
  /** Zero is the first temporary failure, then one day, three days and weekly. */
  misses: number;
  failed?: boolean;
}

export interface CachedAudio {
  file: string;
  size: number;
  quality: string;
  mediaType?: OnlineStream['mediaType'];
  loudness?: OnlineStream['loudness'];
  validator: string;
  headDigest: string;
  created: number;
  qualityCheck?: QualityCheck;
  generation?: string;
}

export const digest = (head: Buffer) =>
  createHash('sha256').update(head).digest('hex').slice(0, 16);

function parseMetadata(raw: string): CachedAudio {
  const meta = JSON.parse(raw) as CachedAudio;
  if (
    !meta ||
    (meta.generation !== undefined &&
      (typeof meta.generation !== 'string' || !/^[a-f0-9-]{36}$/.test(meta.generation))) ||
    typeof meta.file !== 'string' ||
    /[\\/?#]/.test(meta.file) ||
    typeof meta.quality !== 'string' ||
    typeof meta.validator !== 'string' ||
    !Number.isFinite(meta.created) ||
    (meta.qualityCheck !== undefined &&
      (!Number.isFinite(meta.qualityCheck?.at) ||
        (meta.qualityCheck.failed !== undefined && typeof meta.qualityCheck.failed !== 'boolean') ||
        ![0, 1, 2, 3].includes(meta.qualityCheck.misses))) ||
    !Number.isSafeInteger(meta.size) ||
    meta.size <= 0 ||
    (meta.mediaType !== undefined && meta.mediaType !== 'audio/mp4') ||
    (meta.loudness !== undefined &&
      (!Number.isFinite(meta.loudness?.lufs) || !Number.isFinite(meta.loudness?.peak)))
  )
    throw new SyntaxError('无效音频缓存信息');
  return meta;
}

/** Unplugging the drive must not leave a song with empty metadata, which could not be told apart. */
const FLUSHED = { flush: true };

/** The metadata of a song, shared by all of its generations. */
const metadataOf = (path: string) => path.replace(/(?:-[a-f0-9-]{36})?\.audio$/, '.audio.json');

/** Beside a generation, marks it as unfinished, damaged or replaced: the next start removes both. */
const markOf = (path: string) => path.replace(/\.audio$/, '.part.json');

/** Bytes the drive can still take. */
export async function freeSpace(directory: string): Promise<number> {
  const { bavail, bsize } = await statfs(directory);
  return bavail * bsize;
}

/** Windows refuses while the metadata is being read, as by a lookup or a virus scan. */
async function moveMetadata(from: string, to: string): Promise<void> {
  for (let wait = 10; ; wait *= 2) {
    try {
      return await rename(from, to);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EPERM' || wait > 320) throw error;
    }
    await sleep(wait);
  }
}

async function remove(file: string) {
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

/** Complete compressed resources only. Signed addresses are never persisted. */
export class AudioFileCache {
  private readonly pins = new Map<string, number>();
  readonly directory: string;
  private budget: number;
  private readonly shared: boolean;
  private readonly onFailure: (() => void) | undefined;
  private stores = Promise.resolve();
  private cleanup = Promise.resolve();
  private discarded = false;
  private readonly retired = new Set<string>();
  private startup: Promise<void> | undefined;
  private ready() {
    return (this.startup ??= this.prepareDirectory().catch((error) => {
      this.startup = undefined;
      throw error;
    }));
  }
  /**
   * A shared folder is created only when the user chooses it. If it is missing later, another
   * drive may have taken its letter.
   */
  private async ensureDirectory() {
    if (this.shared) await access(this.directory);
    else await mkdir(this.directory, { recursive: true });
  }
  private async prepareDirectory() {
    await this.ensureDirectory();
    const entries = await readdir(this.directory);
    for (const name of entries) {
      if (!/^[a-f0-9]{64}-[a-f0-9-]{36}\.part(?:\.json)?$/.test(name)) continue;
      const file = join(this.directory, name);
      try {
        if (name.endsWith('.json'))
          await this.removeMarked(file.replace(/\.part\.json$/, '.audio'));
        await remove(file);
      } catch (error) {
        console.warn('无法清理残留音频缓存', error);
      }
    }
  }
  /** Closing during an upgrade can leave the version still in use marked; that one stays. */
  private async removeMarked(audio: string) {
    try {
      const { generation } = parseMetadata(await readFile(metadataOf(audio), 'utf8'));
      if (generation && audio.endsWith(`-${generation}.audio`)) return;
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error;
    }
    await remove(audio);
  }
  /** `shared` folders may hold the user's own files; only songs with metadata are ours there. */
  constructor(
    directory: string,
    budget = 2 * 1024 ** 3,
    { shared = false, onFailure }: { shared?: boolean; onFailure?: () => void } = {},
  ) {
    this.directory = directory;
    this.budget = budget;
    this.shared = shared;
    this.onFailure = onFailure;
  }
  /** Tells the owner that the folder could not be read or written. */
  reportFailure(error: unknown): void {
    if (error instanceof Error && 'syscall' in error) this.onFailure?.();
  }
  key(identity: string, quality: string, dolby: boolean, account: string): string {
    return createHash('sha256')
      .update(JSON.stringify([identity, quality, dolby, account]))
      .digest('hex');
  }
  private readonly playback = new Set<Promise<Buffer>>();
  trackRead(request: Promise<Buffer>) {
    this.playback.add(request);
    const done = () => this.playback.delete(request);
    void request.then(done, done);
  }
  async idle() {
    while (this.playback.size) await Promise.allSettled(this.playback);
  }
  async lookup(key: string, chunkSize: number) {
    await this.ready();
    const base = join(this.directory, key + '.audio');
    let path = base;
    this.pin(path);

    try {
      const meta = parseMetadata(await readFile(path + '.json', 'utf8'));
      if (meta.generation) {
        path = join(this.directory, key + '-' + meta.generation + '.audio');
        this.pin(path);
        this.release(base);
      }
      const handle = await open(path, 'r');
      const head = Buffer.alloc(Math.min(chunkSize, meta.size));
      try {
        if (
          (await handle.stat()).size !== meta.size ||
          (await handle.read(head, 0, head.length, 0)).bytesRead !== head.length ||
          digest(head) !== meta.headDigest
        )
          throw new SyntaxError('音频缓存不完整');
      } finally {
        await handle.close();
      }
      // Found damaged further on in the meantime. Nothing may be awaited after this.
      if (this.retired.has(path)) throw new SyntaxError('音频缓存已失效');
      return { path, meta, head };
    } catch (error) {
      this.release(path);
      if (error instanceof SyntaxError) {
        if (await this.owns(path)) await this.invalidate(path);
      } else if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // A missing drive also reports a missing file; only then does this fail.
      else await this.ensureDirectory();
      return null;
    }
  }
  isRetired(path: string) {
    return this.retired.has(path);
  }
  /** Only update the copy that was checked. A newer download may already own the key. */
  recordQualityCheck(
    path: string,
    created: number,
    qualityCheck: QualityCheck,
    signal: AbortSignal,
  ) {
    return this.exclusive(async () => {
      if (signal.aborted || this.retired.has(path)) return;
      const metadata = metadataOf(path);
      const meta = parseMetadata(await readFile(metadata, 'utf8'));
      const suffix = meta.generation ? '-' + meta.generation + '.audio' : '.audio';
      if (meta.created !== created || metadata.replace(/\.audio\.json$/, suffix) !== path) return;
      const temporary = metadata.replace(/\.audio\.json$/, '-' + randomUUID() + '.part.json');
      try {
        await writeFile(temporary, JSON.stringify({ ...meta, qualityCheck }), FLUSHED);
        signal.throwIfAborted();
        await moveMetadata(temporary, metadata);
      } finally {
        await remove(temporary);
      }
    });
  }
  /** Removes a damaged song. */
  invalidate(path: string): Promise<void> {
    return this.exclusive(() => this.removeSong(path));
  }
  /** Can be cancelled until the first file is removed. */
  private async removeSong(path: string, signal?: AbortSignal) {
    const base = path.replace(/-[a-f0-9-]{36}\.audio$/, '.audio');
    const metadata = metadataOf(path);
    let current = false;
    // A decoder or LRU cleanup can still refer to the previous generation.
    if (!this.retired.has(path)) {
      const raw = await readFile(metadata, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (raw) {
        let owner = base;
        try {
          const meta = JSON.parse(raw) as CachedAudio;
          if (meta?.generation) owner = base.slice(0, -6) + '-' + meta.generation + '.audio';
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
        current = owner === path;
      }
    }
    // Without its metadata a file can no longer be told apart, so a song that cannot be removed
    // yet keeps it, and one in use is removed by its last reader.
    signal?.throwIfAborted();
    if (!this.pins.has(path)) await remove(path);
    else {
      this.retired.add(path);
      // The app may close before the last reader does.
      if (current && path !== base) return moveMetadata(metadata, markOf(path));
    }
    if (current) await remove(metadata);
  }
  async touch(path: string) {
    const now = new Date();
    await utimes(path, now, now);
  }
  async settled() {
    await this.stores;
    await this.cleanup;
  }
  /**
   * Publishing and cleaning up take turns, so neither removes a file the other is handling. A task
   * must not wait for another one, as `lookup` and `invalidate` do.
   */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.cleanup.then(task);
    this.cleanup = run.then(
      () => {},
      () => {},
    );
    return run;
  }
  /** Bytes taken by complete songs. */
  async usage(replacing?: string): Promise<number> {
    return (await this.files(replacing)).reduce((sum, file) => sum + file.size, 0);
  }
  /** Files in use stay even above a lower budget; the next save evicts them once released. */
  async setBudget(budget: number): Promise<void> {
    this.budget = budget;
    await this.exclusive(() => this.evict(budget));
  }
  /** Removes every song that no stream is using. */
  async clear(): Promise<void> {
    await this.exclusive(() => this.evict(0));
  }
  /** Leaves this folder for another one: songs in use are removed once their streams close. */
  async discard(): Promise<void> {
    this.discarded = true;
    await this.exclusive(async () => {
      if (!this.discarded) return;
      await this.evict(0);
      if (!this.discarded) return;
      await rmdir(this.directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error;
      });
    });
  }
  /** Uses a discarded folder again, once any cleanup under way has finished. */
  restore(): Promise<void> {
    this.discarded = false;
    return this.cleanup;
  }
  async find(key: string, size: number, head: Buffer): Promise<string | null> {
    await this.ready();
    const file = join(this.directory, `${key}.audio`);
    try {
      const handle = await open(file, 'r');
      try {
        if ((await handle.stat()).size !== size) return null;
        const bytes = Buffer.alloc(head.length);
        const read = await handle.read(bytes, 0, bytes.length, 0);
        if (read.bytesRead !== head.length || !bytes.equals(head)) return null;
        this.pin(file);
        return file;
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  pin(file: string): void {
    this.pins.set(file, (this.pins.get(file) ?? 0) + 1);
  }
  release(file: string): void {
    const count = this.pins.get(file) ?? 0;
    if (count <= 1) {
      this.pins.delete(file);
      if (this.retired.delete(file))
        void remove(file)
          .then(() => remove(markOf(file)))
          .catch(console.warn);
      else if (this.discarded) void this.discard().catch(console.warn);
    } else this.pins.set(file, count - 1);
  }
  store(
    key: string,
    size: number,
    chunkSize: number,
    read: (index: number) => Promise<Buffer>,
    signal: AbortSignal,
    meta?: CachedAudio,
    progress?: PendingAudio,
  ): Promise<string> {
    const task = this.stores.then(() =>
      this.writeResource(key, size, chunkSize, read, signal, meta, progress),
    );
    const done = () => {
      if (this.discarded) void this.discard().catch(console.warn);
    };
    this.stores = task.then(done, (error) => {
      this.reportFailure(error);
      done();
    });
    return task;
  }
  private async writeResource(
    key: string,
    size: number,
    chunkSize: number,
    read: (index: number) => Promise<Buffer>,
    signal: AbortSignal,
    meta?: CachedAudio,
    progress?: PendingAudio,
  ): Promise<string> {
    signal.throwIfAborted();
    if (size > this.budget) throw new Error('音频超过缓存预算');
    await this.ready();
    await this.ensureDirectory();
    const generation = randomUUID();
    const temporary = join(this.directory, key + '-' + generation + '.part');
    const base = join(this.directory, key + '.audio');
    // A song found damaged may still be waiting for its removal.
    await this.cleanup;
    const hit = meta && (await this.lookup(key, chunkSize));
    if (
      hit &&
      hit.meta.validator === meta.validator &&
      hit.meta.headDigest === meta.headDigest &&
      hit.meta.size === size &&
      hit.meta.file === meta.file
    ) {
      try {
        signal.throwIfAborted();
        // Only a fresh platform resolution renews a downgrade, never a local read or fork.
        if (meta.created > hit.meta.created) {
          await writeFile(
            temporary + '.json',
            JSON.stringify({ ...meta, generation: hit.meta.generation }),
            FLUSHED,
          );
          signal.throwIfAborted();
          await this.exclusive(async () => {
            if (this.retired.has(hit.path)) await remove(temporary + '.json');
            else await moveMetadata(temporary + '.json', base + '.json');
          });
        }
        // Found damaged in the meantime, it is saved again.
        if (!this.retired.has(hit.path)) return hit.path;
      } catch (error) {
        this.release(hit.path);
        await remove(temporary + '.json');
        throw error;
      }
    }
    // Keep the last complete version available until its replacement finishes downloading.
    if (hit) this.release(hit.path);
    if (meta && !hit && (await this.occupied(base + '.json')))
      throw new Error('缓存文件夹中有来源不明的同名文件，保留原文件');
    const existing = meta ? null : await this.find(key, size, await read(0));
    if (existing) {
      if (signal.aborted) this.release(existing);
      signal.throwIfAborted();
      return existing;
    }
    await this.exclusive(() =>
      this.makeRoom(size, { replacing: hit?.path, signal, downloaded: false }),
    );
    signal.throwIfAborted();
    const handle = await open(temporary, 'wx+');
    if (progress) progress.handle = handle;
    try {
      for (let index = 0; index * chunkSize < size; index++) {
        signal.throwIfAborted();
        const bytes = await read(index);
        signal.throwIfAborted();
        if (bytes.length !== Math.min(chunkSize, size - index * chunkSize))
          throw new Error('缓存音频范围不完整');
        // Windows may move the shared file cursor during a concurrent playback read.
        const start = index * chunkSize;
        let offset = 0;
        while (offset < bytes.length) {
          const { bytesWritten } = await handle.write(
            bytes,
            offset,
            bytes.length - offset,
            start + offset,
          );
          if (bytesWritten === 0) throw new Error('缓存音频写入未完成');
          offset += bytesWritten;
        }
        if (progress) progress.written += bytes.length;
      }
      if (progress) progress.handle = null;
      await handle.close();
      signal.throwIfAborted();
      // Readers open by path on every seek. Publish a separate generation while the old
      // path is pinned, then atomically point new readers at it via the metadata.
      return await this.exclusive(async () => {
        const old = hit?.path ?? base;
        // Overwriting a saved song would lose it if the app closed before its metadata follows. In a
        // shared folder the plain name may belong to a file of the user's own.
        const separate = meta && (hit || this.shared || this.pins.has(old));
        const file = separate ? join(this.directory, key + '-' + generation + '.audio') : base;
        // Past this point the finished download takes the place of the songs removed for it.
        await this.prune(size, {
          replacing: this.pins.has(old) ? undefined : old,
          signal,
          downloaded: true,
        });
        // A speculative download has no last-played time. Evict it before played tracks.
        if (meta) {
          await utimes(temporary, new Date(), new Date(0));
          await writeFile(
            temporary + '.json',
            JSON.stringify(separate ? { ...meta, generation } : meta),
            FLUSHED,
          );
        }
        if (this.pins.has(file)) throw new Error('旧版音频缓存正在使用');
        // The app may close before the last reader of the old version does.
        const replaced = hit && old !== base && !this.retired.has(old) ? markOf(old) : null;
        await rename(temporary, file);
        if (meta) {
          try {
            if (replaced) await writeFile(replaced, '');
            await moveMetadata(temporary + '.json', base + '.json');
          } catch (error) {
            if (replaced) await remove(replaced).catch(console.warn);
            if (separate) await remove(file).catch(console.warn);
            throw error;
          }
        }
        // Without a hit, a shared folder can only have a file of someone else under the plain name.
        if (separate && (hit || !this.shared)) {
          if (this.pins.has(old)) this.retired.add(old);
          else
            await remove(old)
              .then(() => remove(markOf(old)))
              .catch(console.warn);
        }
        this.pin(file);
        return file;
      });
    } catch (error) {
      if (progress) progress.handle = null;
      await handle.close();
      await remove(temporary);
      if (meta) await remove(temporary + '.json');
      throw error;
    }
  }
  /**
   * On a nearly full drive, older songs give way to the next one before the limit is reached. The
   * version being replaced stays, as its replacement may never finish.
   */
  private async makeRoom(size: number, saving: Saving): Promise<void> {
    const missing = size + SPACE_MARGIN - (await freeSpace(this.directory));
    if (missing <= 0) return;
    const limit = (await this.usage(saving.replacing)) - missing;
    if (limit >= 0 && (await this.evict(limit, saving)) <= limit) return;
    this.onFailure?.();
    throw new Error('磁盘空间不足，无法缓存音频');
  }
  async prune(reserve = 0, saving?: Saving): Promise<void> {
    if ((await this.evict(this.budget - reserve, saving)) + reserve > this.budget)
      throw new Error('音频缓存预算被正在使用的歌曲占用');
  }
  private async files(replacing?: string) {
    await this.ready();
    await this.ensureDirectory();
    const entries = await readdir(this.directory);
    const names = new Set(entries);
    return (
      await Promise.all(
        entries
          .filter(
            (name) =>
              /^[a-f0-9]{64}(?:-[a-f0-9-]{36})?\.audio$/.test(name) &&
              (!this.shared || names.has(metadataOf(name))) &&
              join(this.directory, name) !== replacing,
          )
          .map(async (name) => {
            const file = join(this.directory, name);
            // Only a plain name can be someone else's beside valid metadata.
            if (name === metadataOf(name).slice(0, -5) && !(await this.owns(file))) return null;
            // The last reader can retire an old generation between readdir and stat.
            const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
              if (error.code !== 'ENOENT') throw error;
              return null;
            });
            return info && { file, size: info.size, time: info.mtimeMs, created: info.birthtimeMs };
          }),
      )
    ).filter((item) => item !== null);
  }
  private async owns(file: string): Promise<boolean> {
    if (!this.shared) return true;
    const metadata = metadataOf(file);
    try {
      const meta = parseMetadata(await readFile(metadata, 'utf8'));
      // Older generations stay ours, but a plain name beside a generation is someone else's.
      return !meta.generation || file + '.json' !== metadata;
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT')
        return false;
      throw error;
    }
  }
  /** Whether the metadata of a song would replace a file that may be the user's own. */
  private async occupied(metadata: string): Promise<boolean> {
    if (!this.shared) return false;
    try {
      parseMetadata(await readFile(metadata, 'utf8'));
      return false;
    } catch (error) {
      if (error instanceof SyntaxError) return true;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }
  /**
   * Removes the least recently played songs until at most `limit` bytes remain. Saving a song
   * removes none if those in use alone take more, or once it is cancelled.
   */
  private async evict(limit: number, saving?: Saving): Promise<number> {
    const files = await this.files(saving?.replacing);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    const used = files.filter(({ file }) => this.pins.has(file));
    if (saving && used.reduce((sum, file) => sum + file.size, 0) > limit) return total;
    let signal = saving?.signal;
    for (const item of files.sort((a, b) => a.time - b.time || a.created - b.created)) {
      if (total <= limit) break;
      if (this.pins.has(item.file) || !(await this.owns(item.file))) continue;
      try {
        await this.removeSong(item.file, signal);
        total -= item.size;
        if (saving?.downloaded) signal = undefined;
      } catch (error) {
        signal?.throwIfAborted();
        // Another program may be holding this one; the others can still go.
        console.warn('无法删除音频缓存', error);
      }
    }
    return total;
  }
}
