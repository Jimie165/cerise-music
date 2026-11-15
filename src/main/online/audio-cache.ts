import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/** Complete compressed resources only. Signed URLs are hashed, never stored in metadata. */
export class AudioFileCache {
  private readonly pins = new Map<string, number>();
  readonly directory: string;
  private readonly budget: number;
  private stores = Promise.resolve();
  constructor(directory: string, budget = 512 * 1024 * 1024) {
    this.directory = directory;
    this.budget = budget;
  }
  key(url: string, quality: string, size: number, validator: string): string {
    return createHash('sha256')
      .update(JSON.stringify([url, quality, size, validator]))
      .digest('hex');
  }
  async find(key: string, size: number, head: Buffer): Promise<string | null> {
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
    if (count <= 1) this.pins.delete(file);
    else this.pins.set(file, count - 1);
  }
  store(
    key: string,
    size: number,
    chunkSize: number,
    read: (index: number) => Promise<Buffer>,
    signal: AbortSignal,
  ): Promise<string> {
    const task = this.stores.then(() => this.writeResource(key, size, chunkSize, read, signal));
    this.stores = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  private async writeResource(
    key: string,
    size: number,
    chunkSize: number,
    read: (index: number) => Promise<Buffer>,
    signal: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted();
    if (size > this.budget) throw new Error('音频超过自动混音缓存预算');
    await mkdir(this.directory, { recursive: true });
    const existing = await this.find(key, size, await read(0));
    signal.throwIfAborted();
    if (existing) return existing;
    const file = join(this.directory, `${key}.audio`);
    const temporary = join(this.directory, `${key}-${randomUUID()}.part`);
    const handle = await open(temporary, 'wx');
    try {
      for (let index = 0; index * chunkSize < size; index++) {
        signal.throwIfAborted();
        const bytes = await read(index);
        signal.throwIfAborted();
        if (bytes.length !== Math.min(chunkSize, size - index * chunkSize))
          throw new Error('缓存音频范围不完整');
        await handle.writeFile(bytes);
      }
      await handle.close();
      signal.throwIfAborted();
      await this.prune(size);
      await rename(temporary, file);
      this.pin(file);
      return file;
    } catch (error) {
      await handle.close();
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }
  async prune(reserve = 0): Promise<void> {
    const entries = await readdir(this.directory);
    const files = await Promise.all(
      entries
        .filter((name) => /^[a-f0-9]{64}\.audio$/.test(name))
        .map(async (name) => {
          const file = join(this.directory, name);
          const info = await stat(file);
          return { file, size: info.size, time: info.mtimeMs };
        }),
    );
    let total = files.reduce((sum, file) => sum + file.size, 0);
    for (const item of files.sort((a, b) => a.time - b.time)) {
      if (total + reserve <= this.budget) break;
      if (this.pins.has(item.file)) continue;
      await unlink(item.file);
      total -= item.size;
    }
    if (total + reserve > this.budget) throw new Error('音频缓存预算被正在使用的歌曲占用');
  }
}
