import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import type { AudioFileCache } from '@main/online/audio-cache.js';
import type { OnlineStream } from '@main/online/audio.js';

const CHUNK_SIZE = 512 * 1024;
const MAX_CHUNKS = 8;
const READ_AHEAD = 2;
const REFRESH_STATUS = [401, 403, 404, 410];
const PREFETCH_MAX_AGE = 5 * 60 * 1000;
const digest = (head: Buffer) => createHash('sha256').update(head).digest('hex').slice(0, 16);

/** Rejects as soon as `signal` aborts, leaving the work behind `promise` running. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const reason = () =>
    signal.reason instanceof Error
      ? signal.reason
      : new DOMException('This operation was aborted', 'AbortError');
  if (signal.aborted) return Promise.reject(reason());
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(reason());
    signal.addEventListener('abort', abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Reads exactly one range; a body running past it stops there, whatever its headers said. */
async function readRange(body: ReadableStream<Uint8Array>, expected: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let received = 0;
  // Leaving the loop early cancels the rest of the body.
  for await (const part of body) {
    received += part.byteLength;
    if (received > expected) throw new Error('音频服务器返回了错误的数据范围');
    parts.push(part);
  }
  if (received !== expected) throw new Error('音频传输中断，数据不完整，请重新播放');
  return Buffer.concat(parts, received);
}

/**
 * A platform audio resource read in bounded 512 KiB ranges. At most eight chunks stay in memory;
 * an expired signed address is resolved again once per chunk, and a size change stops playback.
 */
export class AudioStream {
  readonly quality: string;
  readonly mediaType: string;
  /** The platform file behind the signed address; stays the same across refreshes. */
  readonly file: string;
  private spec: OnlineStream;
  private length: number | undefined;
  private position = 0;
  private readonly defaultReader = Symbol('reader');
  private readonly readers = new Map<symbol, number>();
  private readonly completedPositions = new Set<number>();
  private refreshing: Promise<void> | null = null;
  private readonly chunks = new Map<number, Buffer>();
  private readonly pending = new Map<
    number,
    { promise: Promise<Buffer>; controller: AbortController; foreground: boolean }
  >();
  private readonly controller = new AbortController();
  private readonly refresh: (signal: AbortSignal) => Promise<OnlineStream>;
  private detachLoadCancellation: (() => void) | undefined;
  private cacheKey = '';
  private cachedFile: string | null = null;
  private materializing: {
    promise: Promise<string>;
    controller: AbortController;
    callers: number;
  } | null = null;
  private validator: string | undefined;
  private headDigest = '';
  private readonly cache: AudioFileCache | undefined;
  constructor(
    spec: OnlineStream,
    refresh: (signal: AbortSignal) => Promise<OnlineStream>,
    signal?: AbortSignal,
    cache?: AudioFileCache,
  ) {
    signal?.throwIfAborted();
    this.cache = cache;
    this.spec = spec;
    this.refresh = refresh;
    this.quality = spec.quality ?? '';
    this.mediaType = spec.mediaType ?? 'application/octet-stream';
    this.file = new URL(spec.url).pathname.split('/').pop() ?? '';
    if (signal) {
      const cancel = () => this.close();
      signal.addEventListener('abort', cancel, { once: true });
      this.detachLoadCancellation = () => signal.removeEventListener('abort', cancel);
    }
  }
  /** The decoder now owns this stream; future load cancellation must not interrupt it. */
  adopt(): void {
    this.detachLoadCancellation?.();
    this.detachLoadCancellation = undefined;
  }
  get size(): number {
    if (this.length === undefined) throw new Error('音频流尚未打开');
    return this.length;
  }
  get loudness(): OnlineStream['loudness'] {
    return this.spec.loudness;
  }
  /** The opened resource's content version: unchanged by refreshes, which reject a new one. */
  get version(): string {
    if (!this.headDigest) throw new Error('音频流尚未打开');
    // The first range tells same-length contents apart where the server sends no validator.
    return `${this.size}:${this.validator ?? ''}:${this.headDigest}`;
  }
  /** Reads the first range, which establishes the resource size. */
  async open(): Promise<this> {
    const head = await this.chunk(0);
    this.headDigest = digest(head);
    if (this.cache) {
      this.cacheKey = this.cache.key(this.spec.url, this.quality, this.size, this.validator ?? '');
      this.cachedFile = await this.cache.find(this.cacheKey, this.size, head);
    }
    return this;
  }
  /**
   * Low-priority full-file preparation shares all in-flight ranges with playback. Callers share
   * one download, which stops once all of them give up or the stream closes.
   */
  async materialize(signal: AbortSignal): Promise<string> {
    if (!this.cache) throw new Error('音频磁盘缓存未配置');
    signal.throwIfAborted();
    if (this.cachedFile) return this.cachedFile;
    if (!this.materializing) {
      const controller = new AbortController();
      const stop = AbortSignal.any([controller.signal, this.controller.signal]);
      const promise = this.cache
        .store(
          this.cacheKey,
          this.size,
          CHUNK_SIZE,
          async (index) => {
            // Playback's outstanding HTTP reads win; never add a competing bulk request. Waits end
            // on cancel, as the cache writes one file at a time.
            while ([...this.pending.values()].some((entry) => !entry.foreground)) {
              await untilAborted(
                Promise.allSettled([...this.pending.values()].map((entry) => entry.promise)),
                stop,
              );
            }
            const range = this.chunk(index);
            const entry = this.pending.get(index);
            try {
              return await untilAborted(range, stop);
            } catch (error) {
              // Releases the range: kept if playback reads into it, else cancelled for a retry.
              if (stop.aborted && entry && this.pending.get(index) === entry) {
                entry.foreground = false;
                this.cancelUnusedReadAhead();
              }
              throw error;
            }
          },
          stop,
        )
        .then((file) => {
          if (this.controller.signal.aborted) {
            this.cache!.release(file);
            this.controller.signal.throwIfAborted();
          }
          this.cachedFile = file;
          return file;
        })
        .finally(() => {
          if (this.materializing?.promise === promise) this.materializing = null;
        });
      this.materializing = { promise, controller, callers: 0 };
    }
    const shared = this.materializing;
    shared.callers++;
    try {
      return await untilAborted(shared.promise, signal);
    } finally {
      // The last caller giving up stops the download.
      if (--shared.callers === 0 && signal.aborted) {
        if (this.materializing === shared) this.materializing = null;
        shared.controller.abort();
      }
    }
  }
  get materializedFile(): string | null {
    return this.cachedFile;
  }
  close(): void {
    this.adopt();
    this.controller.abort();
    if (this.cachedFile) this.cache?.release(this.cachedFile);
    this.cachedFile = null;
    this.chunks.clear();
    this.readers.clear();
    this.completedPositions.clear();
  }
  onClose(callback: () => void): void {
    this.controller.signal.addEventListener('abort', callback, { once: true });
  }
  chunk(index: number, foreground = true): Promise<Buffer> {
    const cached = this.chunks.get(index);
    if (cached) return Promise.resolve(cached);
    if (this.cachedFile) return this.diskChunk(index);
    let pending = this.pending.get(index);
    if (!pending) {
      const controller = new AbortController();
      const entry = { controller, foreground, promise: Promise.resolve<Buffer>(Buffer.alloc(0)) };
      entry.promise = this.fetchWithRetry(index, controller.signal).finally(() => {
        if (this.pending.get(index) === entry) this.pending.delete(index);
      });
      pending = entry;
      this.pending.set(index, pending);
    }
    if (foreground) pending.foreground = true;
    return pending.promise;
  }
  private async diskChunk(index: number): Promise<Buffer> {
    const start = index * CHUNK_SIZE;
    if (start < 0 || start >= this.size) throw new Error('音频读取超出范围');
    const handle = await open(this.cachedFile!, 'r');
    try {
      const bytes = Buffer.alloc(Math.min(CHUNK_SIZE, this.size - start));
      const result = await handle.read(bytes, 0, bytes.length, start);
      if (result.bytesRead !== bytes.length) throw new Error('音频缓存不完整');
      this.controller.signal.throwIfAborted();
      this.keep(index, bytes);
      return bytes;
    } finally {
      await handle.close();
    }
  }
  /** Serves `index` and keeps the following chunks loading in the background. */
  async read(index: number, reader = this.defaultReader): Promise<Buffer> {
    this.position = index;
    this.readers.set(reader, index);
    // Consume only a matching continuation window; unrelated probes retain theirs.
    for (const position of this.completedPositions)
      if (index >= position && index <= position + READ_AHEAD)
        this.completedPositions.delete(position);
    this.cancelUnusedReadAhead();
    // Reader-owned requests remain cancellable when their last reader goes away.
    const result = await this.chunk(index, false);
    for (let ahead = 1; this.readers.get(reader) === index && ahead <= READ_AHEAD; ahead++) {
      const next = index + ahead;
      if (this.length !== undefined && next * CHUNK_SIZE < this.length)
        this.chunk(next, false).catch(() => {});
    }
    return result;
  }
  releaseReader(reader: symbol, completed = false): void {
    const position = this.readers.get(reader);
    if (completed && position !== undefined) {
      this.completedPositions.delete(position);
      this.completedPositions.add(position);
      // Retain bounded head/tail windows without accumulating every past range.
      while (this.completedPositions.size > 2)
        this.completedPositions.delete(this.completedPositions.values().next().value!);
    }
    this.readers.delete(reader);
    this.cancelUnusedReadAhead();
  }
  private cancelUnusedReadAhead(): void {
    for (const [key, task] of this.pending) {
      const needed =
        [...this.completedPositions].some(
          (position) => key > position && key <= position + READ_AHEAD,
        ) || [...this.readers.values()].some((index) => key >= index && key <= index + READ_AHEAD);
      if (!task.foreground && !needed) {
        task.controller.abort();
        this.pending.delete(key);
      }
    }
  }
  private async fetchWithRetry(index: number, signal: AbortSignal): Promise<Buffer> {
    try {
      return await this.fetchChunk(index, signal);
    } catch (error) {
      if (this.controller.signal.aborted || signal.aborted || !(error instanceof TypeError))
        throw error;
      // fetch() rejects with TypeError on transient network failures; retry once.
      return this.fetchChunk(index, signal);
    }
  }
  private async renew(): Promise<void> {
    this.refreshing ??= this.refresh(this.controller.signal)
      .then(async (spec) => {
        // The same length and no validator can still be other content: a renewed address is
        // accepted only with the first range this stream opened with.
        if (this.headDigest && (await this.headDigestOf(spec)) !== this.headDigest)
          throw new Error('音频资源发生变化，请重新播放');
        this.spec = spec;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }
  private async headDigestOf(spec: OnlineStream): Promise<string> {
    const endpoint = new URL(spec.url);
    if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('无效平台音频地址');
    const response = await fetch(endpoint, {
      headers: {
        Referer: spec.referer,
        Range: `bytes=0-${CHUNK_SIZE - 1}`,
        'Accept-Encoding': 'identity',
      },
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(20000)]),
    });
    // Only the first range is read: the headers are checked before the body, and a body that
    // runs past the range stops there.
    const expected = Math.min(CHUNK_SIZE, this.size);
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '');
    const problem = !response.ok
      ? `音频服务器拒绝读取（HTTP ${response.status}），请重新播放`
      : response.status !== 206 || !range || !response.body
        ? '音频服务器不支持范围读取'
        : Number(range[3]) !== this.size
          ? '音频资源发生变化，请重新播放'
          : Number(range[1]) !== 0 || Number(range[2]) !== expected - 1
            ? '音频服务器返回了错误的数据范围'
            : null;
    if (problem) {
      await response.body?.cancel().catch(() => {});
      throw new Error(problem);
    }
    return digest(await readRange(response.body!, expected));
  }
  private async fetchChunk(index: number, requestSignal: AbortSignal): Promise<Buffer> {
    const start = index * CHUNK_SIZE;
    const signal = AbortSignal.any([
      this.controller.signal,
      requestSignal,
      AbortSignal.timeout(20000),
    ]);
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      // One address per attempt, even if another request renews it meanwhile.
      const spec = this.spec;
      const endpoint = new URL(spec.url);
      if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('无效平台音频地址');
      response = await fetch(endpoint, {
        headers: {
          Referer: spec.referer,
          Range: `bytes=${start}-${start + CHUNK_SIZE - 1}`,
          'Accept-Encoding': 'identity',
        },
        signal,
      });
      if (attempt === 0 && REFRESH_STATUS.includes(response.status)) {
        // The expired response is discarded either way; a dropped connection must not skip
        // the renewal.
        await response.body?.cancel().catch(() => {});
        // A late refusal of an address another request has already renewed retries on the
        // current one instead of renewing again.
        if (this.spec === spec) await this.renew();
        continue;
      }
      break;
    }
    if (!response?.ok || !response.body)
      throw new Error(`音频服务器拒绝读取（HTTP ${response?.status ?? 0}），请重新播放`);
    let total: number;
    if (response.status === 206) {
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '');
      total = Number(match?.[3]);
      if (
        !match ||
        Number(match[1]) !== start ||
        !Number.isSafeInteger(total) ||
        total <= start ||
        Number(match[2]) !== Math.min(start + CHUNK_SIZE, total) - 1
      ) {
        await response.body.cancel();
        throw new Error('音频服务器返回了错误的数据范围');
      }
    } else {
      total = Number(response.headers.get('Content-Length'));
      if (start !== 0 || !Number.isSafeInteger(total) || total <= 0 || total > CHUNK_SIZE) {
        await response.body.cancel();
        throw new Error('音频服务器不支持范围读取');
      }
    }
    if (this.length !== undefined && total !== this.length) {
      await response.body.cancel();
      throw new Error('音频资源发生变化，请重新播放');
    }
    this.length = total;
    const validator = response.headers.get('etag') ?? response.headers.get('last-modified') ?? '';
    if (this.validator !== undefined && validator !== this.validator) {
      await response.body.cancel();
      throw new Error('音频资源版本发生变化，请重新播放');
    }
    this.validator = validator;
    const bytes = await readRange(response.body, Math.min(CHUNK_SIZE, total - start));
    signal.throwIfAborted();
    this.keep(index, bytes);
    return bytes;
  }
  private keep(index: number, bytes: Buffer): void {
    if (this.chunks.size >= MAX_CHUNKS) {
      // Keep the header chunk and the read window; drop the chunk farthest from playback.
      let victim: number | undefined;
      for (const key of this.chunks.keys())
        if (
          key !== 0 &&
          (victim === undefined || Math.abs(key - this.position) > Math.abs(victim - this.position))
        )
          victim = key;
      if (victim !== undefined) this.chunks.delete(victim);
    }
    this.chunks.set(index, bytes);
  }
}

/** Loopback HTTP endpoint that lets FFmpeg seek inside online audio with range requests. */
export class StreamServer {
  private readonly urls = new WeakMap<AudioStream, string>();
  private readonly streams = new Map<string, AudioStream>();
  private readonly server: Server;
  private readonly port: number;
  private constructor(server: Server, port: number) {
    this.server = server;
    this.port = port;
  }
  static async start(): Promise<StreamServer> {
    let instance: StreamServer | null = null;
    const server = createServer((request, response) => {
      instance!.handle(request, response).catch(() => response.destroy());
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法启动在线音频服务');
    instance = new StreamServer(server, address.port);
    return instance;
  }
  register(stream: AudioStream): string {
    const existing = this.urls.get(stream);
    if (existing) return existing;
    const token = randomUUID();
    this.streams.set(token, stream);
    const url = `http://127.0.0.1:${this.port}/${token}`;
    this.urls.set(stream, url);
    stream.onClose(() => {
      this.streams.delete(token);
      this.urls.delete(stream);
    });
    return url;
  }
  /** Stops serving the address and cancels its downloads. */
  release(url: string | null | undefined): void {
    if (!url) return;
    const token = new URL(url).pathname.slice(1);
    this.streams.get(token)?.close();
    this.streams.delete(token);
  }
  stream(url: string): AudioStream | undefined {
    return this.streams.get(new URL(url).pathname.slice(1));
  }
  async close(): Promise<void> {
    for (const stream of this.streams.values()) stream.close();
    this.streams.clear();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const stream = this.streams.get((request.url ?? '').slice(1));
    if (!stream || (request.method !== 'GET' && request.method !== 'HEAD')) {
      response.writeHead(404).end();
      return;
    }
    const length = stream.size;
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = Math.min(range?.[2] ? Number(range[2]) : length - 1, length - 1);
    if (start > end) {
      response.writeHead(416, { 'Content-Range': `bytes */${length}` }).end();
      return;
    }
    response.writeHead(range ? 206 : 200, {
      'Content-Type': stream.mediaType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${length}` } : {}),
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    let position = start;
    const reader = Symbol('http reader');
    response.once('close', () => stream.releaseReader(reader, response.writableFinished));
    while (position <= end && !response.destroyed) {
      const index = Math.floor(position / CHUNK_SIZE);
      const bytes = await stream.read(index, reader);
      if (response.destroyed) break;
      const offset = position - index * CHUNK_SIZE;
      const slice = bytes.subarray(offset, Math.min(bytes.byteLength, offset + end - position + 1));
      position += slice.byteLength;
      if (!response.write(slice) && !response.destroyed) {
        // FFmpeg stops reading while the decoded buffer is full; wait instead of downloading on.
        const pending = new AbortController();
        try {
          await Promise.race([
            once(response, 'drain', { signal: pending.signal }),
            once(response, 'close', { signal: pending.signal }),
          ]);
        } finally {
          pending.abort();
        }
      }
    }
    response.end();
  }
}

/** Bounded nearby-track tasks; playback can adopt an unfinished task. */
export class PrefetchSlot {
  private readonly tasks = new Map<
    string,
    { at: number; promise: Promise<AudioStream>; controller: AbortController }
  >();
  private discard(target: string): void {
    const task = this.tasks.get(target);
    this.tasks.delete(target);
    task?.controller.abort();
    if (task)
      void task.promise.then(
        (stream) => stream.close(),
        () => {},
      );
  }
  clear(): void {
    for (const target of this.tasks.keys()) this.discard(target);
  }
  prepare(
    target: string,
    open: (signal: AbortSignal) => Promise<AudioStream>,
  ): Promise<AudioStream> {
    const existing = this.tasks.get(target);
    if (existing && Date.now() - existing.at <= PREFETCH_MAX_AGE) {
      this.tasks.delete(target);
      this.tasks.set(target, existing);
      return existing.promise;
    }
    this.discard(target);
    while (this.tasks.size >= 2) this.discard(this.tasks.keys().next().value!);
    const controller = new AbortController();
    const task = { at: Date.now(), promise: open(controller.signal), controller };
    this.tasks.set(target, task);
    return task.promise.then(
      (stream) => stream,
      (error) => {
        if (this.tasks.get(target) === task) this.tasks.delete(target);
        throw error;
      },
    );
  }
  take(target: string, signal?: AbortSignal): Promise<AudioStream> | null {
    signal?.throwIfAborted();
    const task = this.tasks.get(target);
    if (!task) return null;
    if (Date.now() - task.at > PREFETCH_MAX_AGE) {
      this.discard(target);
      return null;
    }
    this.tasks.delete(target);
    signal?.addEventListener('abort', () => task.controller.abort(), { once: true });
    return task.promise;
  }
}
