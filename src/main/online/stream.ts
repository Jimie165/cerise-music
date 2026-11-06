import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { OnlineStream } from '@main/online/audio.js';

const CHUNK_SIZE = 512 * 1024;
const MAX_CHUNKS = 8;
const READ_AHEAD = 2;
const REFRESH_STATUS = [401, 403, 404, 410];
const PREFETCH_MAX_AGE = 5 * 60 * 1000;

/**
 * A platform audio resource read in bounded 512 KiB ranges. At most eight chunks stay in memory;
 * an expired signed address is resolved again once per chunk, and a size change stops playback.
 */
export class AudioStream {
  readonly quality: string;
  private spec: OnlineStream;
  private length: number | undefined;
  private position = 0;
  private refreshing: Promise<void> | null = null;
  private readonly chunks = new Map<number, Buffer>();
  private readonly pending = new Map<number, Promise<Buffer>>();
  private readonly controller = new AbortController();
  private readonly refresh: () => Promise<OnlineStream>;
  constructor(spec: OnlineStream, refresh: () => Promise<OnlineStream>) {
    this.spec = spec;
    this.refresh = refresh;
    this.quality = spec.quality ?? '';
  }
  get size(): number {
    if (this.length === undefined) throw new Error('音频流尚未打开');
    return this.length;
  }
  /** Reads the first range, which establishes the resource size. */
  async open(): Promise<this> {
    await this.chunk(0);
    return this;
  }
  close(): void {
    this.controller.abort();
    this.chunks.clear();
  }
  chunk(index: number): Promise<Buffer> {
    const cached = this.chunks.get(index);
    if (cached) return Promise.resolve(cached);
    let pending = this.pending.get(index);
    if (!pending) {
      pending = this.fetchWithRetry(index).finally(() => this.pending.delete(index));
      this.pending.set(index, pending);
    }
    return pending;
  }
  /** Serves `index` and keeps the following chunks loading in the background. */
  async read(index: number): Promise<Buffer> {
    this.position = index;
    for (let ahead = 1; ahead <= READ_AHEAD; ahead++) {
      const next = index + ahead;
      if (this.length !== undefined && next * CHUNK_SIZE < this.length)
        this.chunk(next).catch(() => {});
    }
    return this.chunk(index);
  }
  private async fetchWithRetry(index: number): Promise<Buffer> {
    try {
      return await this.fetchChunk(index);
    } catch (error) {
      if (this.controller.signal.aborted || !(error instanceof TypeError)) throw error;
      // fetch() rejects with TypeError on transient network failures; retry once.
      return this.fetchChunk(index);
    }
  }
  private async renew(): Promise<void> {
    this.refreshing ??= this.refresh()
      .then((spec) => {
        this.spec = spec;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }
  private async fetchChunk(index: number): Promise<Buffer> {
    const start = index * CHUNK_SIZE;
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(20000)]);
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const endpoint = new URL(this.spec.url);
      if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('无效平台音频地址');
      response = await fetch(endpoint, {
        headers: {
          Referer: this.spec.referer,
          Range: `bytes=${start}-${start + CHUNK_SIZE - 1}`,
          'Accept-Encoding': 'identity',
        },
        signal,
      });
      if (attempt === 0 && REFRESH_STATUS.includes(response.status)) {
        await response.body?.cancel();
        await this.renew();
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
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength !== Math.min(CHUNK_SIZE, total - start))
      throw new Error('音频传输中断，数据不完整，请重新播放');
    if (!this.controller.signal.aborted) this.keep(index, bytes);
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
    const token = randomUUID();
    this.streams.set(token, stream);
    return `http://127.0.0.1:${this.port}/${token}`;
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
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${length}` } : {}),
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    let position = start;
    while (position <= end && !response.destroyed) {
      const index = Math.floor(position / CHUNK_SIZE);
      const bytes = await stream.read(index);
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

/** One next-track stream prepared ahead of time; any newer request invalidates older work. */
export class PrefetchSlot {
  private revision = 0;
  private target: string | null = null;
  private ready: { at: number; stream: AudioStream } | null = null;
  begin(target: string | null): number {
    this.ready?.stream.close();
    this.ready = null;
    this.target = target;
    return ++this.revision;
  }
  finish(revision: number, stream: AudioStream): void {
    if (revision === this.revision && this.target) this.ready = { at: Date.now(), stream };
    else stream.close();
  }
  /** Consumption also invalidates unfinished work, so late results cannot repopulate the slot. */
  take(target: string): AudioStream | null {
    const ready = this.ready;
    const matches = this.target === target;
    this.ready = null;
    this.target = null;
    this.revision++;
    if (ready && matches && Date.now() - ready.at <= PREFETCH_MAX_AGE) return ready.stream;
    ready?.stream.close();
    return null;
  }
}
