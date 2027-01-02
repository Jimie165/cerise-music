import type { OnlineAccounts } from '@main/online/accounts.js';
import { SeekQueue } from '@main/online/seek.js';
import { AudioStream, PrefetchSlot, StreamServer, qualityRank } from '@main/online/stream.js';
import { cacheCover } from '@main/online/artwork.js';
import { closeCovers, recordCover } from '@main/online/cover-cache.js';
import { cacheVideoCover } from '@main/online/video-artwork.js';
import type { OnlineTrack, OnlineQuality, OnlineAudioDetails } from '@shared/music-catalog.js';
import { onlineArtworkCandidates } from '@shared/online-artwork.js';
import {
  dolbySourceQuality,
  dolbyCandidateFile,
  dolbyCandidateKey,
  resolveAudio,
  resolveDolbyAudio,
} from '@main/online/audio.js';
import type { OnlineStream } from '@main/online/audio.js';
import { catalog, refreshTrack } from '@main/online/catalog.js';
import { musicProvider } from '@main/online/accounts.js';
import { loadWithFallback } from '@main/online/fallback.js';
import { app, BrowserWindow, dialog, ipcMain, net, protocol } from 'electron';
import { watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import {
  copyFile,
  mkdir,
  readFile,
  realpath,
  rm,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { AUDIO_CACHE_LIMITS, LOCAL_METHODS } from '@shared/local-api.js';
import type {
  AudioCacheLocation,
  AudioCacheStatus,
  FileDialogOptions,
  LocalMethod,
  GaplessSong,
  NearbyTrack,
  PreparedAudio,
} from '@shared/local-api.js';
import { LocalCore, localExecutable } from '@main/local-core.js';
import { AudioFileCache, CACHE_WAIT_MS, freeSpace } from '@main/online/audio-cache.js';
import { MixAnalyzer } from '@main/automix/analyzer.js';
import { MixCoordinator } from '@main/automix/coordinator.js';
import type { MixSource } from '@main/automix/coordinator.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'cerise-resource',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
const images = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
export interface LocalBackend {
  close(): Promise<void>;
}
export const localDataDirectory = (): string => join(app.getPath('userData'), 'local-music');
/** The user's own folder may hold anything, so songs always go in a subfolder of it. */
const CACHE_FOLDER = 'Cerise Music Cache';
const CACHE_RETRY_MS = 30_000;
/** Enough for a long lossless song; a chosen folder with less cannot serve as the cache. */
const CACHE_MIN_SPACE = 256 * 1024 ** 2;
async function readCacheDirectory(settings: string): Promise<string | null> {
  try {
    const { directory } = JSON.parse(await readFile(settings, 'utf8')) as { directory?: unknown };
    if (typeof directory === 'string' && isAbsolute(directory)) return directory;
    throw new SyntaxError('无效音频缓存位置');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.warn('无法读取音频缓存位置，改用默认位置', error);
    return null;
  }
}
export async function setupLocalBackend(accounts: OnlineAccounts): Promise<LocalBackend> {
  const data = localDataDirectory();
  await mkdir(data, { recursive: true });
  const dataRoot = await realpath(data);
  const selected = new Set<string>();
  const resources = new Map<string, string>();
  const resourceKeys = new Map<string, string>();
  const videoCovers = new Map<string, Promise<string | null>>();
  const native = app.isPackaged
    ? join(process.resourcesPath, 'native')
    : join(app.getAppPath(), 'build/native/release');
  const built = localExecutable(native);
  // In development the core runs from a copy, so the linker can replace the built binary.
  const executable = app.isPackaged ? built : built.replace(/(?=\.exe$)|$/, '.dev');
  const createCore = () =>
    new LocalCore(executable, data, (name, payload) => {
      if (name === 'audio:mix-refresh') {
        // A pending Atmos source fell back to PCM while the pair was being planned.
        mixer.refresh();
        return;
      }
      if (
        name === 'audio:next-cleared' &&
        queuedStream?.token === (payload as { token: string }).token
      ) {
        releaseQueued();
      }
      // A crossfading track keeps reading its source until native retires its deck.
      if (name === 'audio:retired' || name === 'local:unavailable') releaseRetiring();
      let forwarded = payload;
      if (name === 'audio:advanced') {
        const event = payload as {
          token: string;
          session_id: number;
          previous_session: number;
          position: number;
          metadata?: Record<string, unknown> | null;
        };
        mixer.advance(event.session_id, event.token, event.position);
        releaseRetiring();
        remember(currentStream?.url);
        retiringStream = currentStream;
        const advanced = queuedStream;
        currentStream = advanced;
        playing(advanced?.url);
        queuedStream = null;
        if (loadingSession === event.previous_session) {
          loadingSession = event.session_id;
          seeks.setSession(event.session_id);
        }
        // Native holds a local cache file path (or null) for SMTC; restore the renderer's cover URL.
        if (advanced && event.metadata && 'online' in event.metadata) {
          forwarded = {
            ...event,
            metadata: { ...event.metadata, cover_path: advanced.coverPath ?? null },
          };
        }
        void advanced?.artwork
          ?.then(async (metadata) => {
            if (!metadata || currentStream !== advanced) return;
            await core.invoke('audio.metadata', { session: event.session_id, metadata });
          })
          .catch(console.error);
      }
      for (const window of BrowserWindow.getAllWindows())
        window.webContents.send('local:event', { name, payload: forwarded });
    });
  // macOS refuses to run a signed binary that was overwritten in place.
  const copyCore = async () => {
    await rm(executable, { force: true });
    await copyFile(built, executable);
  };
  if (!app.isPackaged) await copyCore();
  let core = createCore();
  // The folder is needed before the renderer starts, so the main process keeps the choice.
  const cacheSettings = join(data, 'audio-cache.json');
  const defaultCacheDirectory = join(data, 'audio-cache');
  let cacheDirectory = (await readCacheDirectory(cacheSettings)) ?? defaultCacheDirectory;
  // The default stands in for a chosen folder until that one proves usable.
  let audioCache = new AudioFileCache(defaultCacheDirectory);
  // Streams keep reading from the folder they started with; it empties as they close.
  const audioCaches = new Map([[audioCache.directory, audioCache]]);
  let cacheLimit: number | undefined;
  const cacheIn = (directory: string) => {
    const cache =
      audioCaches.get(directory) ??
      new AudioFileCache(directory, undefined, {
        shared: true,
        onFailure: () => void checkCache(),
      });
    audioCaches.set(directory, cache);
    return cache;
  };
  const discardCache = (cache: AudioFileCache) =>
    void cache.discard().catch((error: unknown) => console.warn('无法清理原音频缓存', error));
  const limitCache = async () => {
    if (cacheLimit)
      await audioCache
        .setBudget(cacheLimit)
        .catch((error: unknown) => console.warn('无法按上限清理音频缓存', error));
  };
  const useCache = async (directory: string) => {
    audioCache = cacheIn(directory);
    void audioCache.restore();
    // Songs prepared from the old folder would keep it in use.
    warming.abort();
    nearby.clear();
    recent.clear();
    await limitCache();
  };
  const checkUsable = async (directory: string) => {
    const probe = join(directory, `${randomUUID()}.tmp`);
    await writeFile(probe, '', { flag: 'wx' });
    await unlink(probe);
    if (directory === defaultCacheDirectory) return;
    // Saved songs can give way to new ones, so they count as space.
    const free = await freeSpace(directory);
    if (free < CACHE_MIN_SPACE && free + (await cacheIn(directory).usage()) < CACHE_MIN_SPACE)
      throw new Error('音频缓存文件夹空间不足');
  };
  let cacheCheck: Promise<void> | null = null;
  let cacheRetry: ReturnType<typeof setTimeout> | undefined;
  /**
   * Moves to the default folder while the chosen one is unavailable, and back afterwards. The test
   * write can wake a sleeping drive, so it runs only after a failure and never for each song.
   */
  const checkCache = (): Promise<void> => {
    if (cacheDirectory === defaultCacheDirectory) return Promise.resolve();
    return (cacheCheck ??= (async () => {
      const directory = cacheDirectory;
      const usable = await checkUsable(directory).then(
        () => true,
        (error: unknown) => {
          console.warn('所选音频缓存文件夹不可用', error);
          return false;
        },
      );
      if (closed || directory !== cacheDirectory) return;
      clearTimeout(cacheRetry);
      if (!usable) cacheRetry = setTimeout(() => void checkCache(), CACHE_RETRY_MS).unref();
      const next = usable ? directory : defaultCacheDirectory;
      if (next === audioCache.directory) return;
      const previous = audioCache;
      const switched = useCache(next);
      // Songs in the chosen folder stay for when it returns. The user may switch again while the
      // limit is applied, so nothing is discarded after that.
      if (usable) discardCache(previous);
      await switched;
    })().finally(() => {
      cacheCheck = null;
    }));
  };
  /** The default stands in at once for a folder that does not answer, until it proves usable. */
  const leaveCache = (cache: AudioFileCache) => {
    if (cache === audioCache) void useCache(defaultCacheDirectory);
    // A check already under way may have decided before this.
    void (cacheCheck ?? Promise.resolve()).then(checkCache);
  };
  const cacheLocation = (): AudioCacheLocation => ({
    directory: cacheDirectory,
    custom: cacheDirectory !== defaultCacheDirectory,
    fallback: audioCache.directory !== cacheDirectory,
  });
  const cacheStatus = async (): Promise<AudioCacheStatus> => {
    const cache = audioCache;
    const usage = await cache.usage().catch((error: unknown) => {
      console.warn('音频缓存文件夹不可用', error);
      return null;
    });
    // A slow folder can answer after the user has already left it.
    return cache === audioCache ? { ...cacheLocation(), usage } : cacheStatus();
  };
  const switchCache = async (target: string) => {
    let directory: string;
    let created = false;
    try {
      // Choosing a folder just left: its cleanup must not remove the folder again.
      await audioCaches.get(target)?.restore();
      created = (await mkdir(target, { recursive: true })) !== undefined;
      // The default keeps its own spelling, which marks it as the default.
      directory = target === defaultCacheDirectory ? target : await realpath(target);
      await checkUsable(directory);
    } catch (error) {
      // A previously chosen folder must survive a failed check so retries can use it.
      if (created) await rmdir(target).catch(() => {});
      throw new Error('所选文件夹无法写入或空间不足，请选择其他文件夹', { cause: error });
    }
    if (directory === cacheDirectory) return checkCache();
    if (directory === defaultCacheDirectory) await rm(cacheSettings, { force: true });
    else await writeFile(cacheSettings, JSON.stringify({ directory }));
    // While the default stands in, the folder being left has songs of its own.
    const left = new Set([audioCache, cacheIn(cacheDirectory)]);
    cacheDirectory = directory;
    const switched = audioCache.directory !== directory && useCache(directory);
    left.delete(audioCache);
    for (const cache of left) discardCache(cache);
    await switched;
  };
  const mixer = new MixCoordinator(
    new MixAnalyzer(
      join(native, 'cerise-analyze.exe'),
      app.isPackaged
        ? join(native, 'automix-models')
        : join(app.getAppPath(), 'build/deps/automix-models'),
      join(data, 'automix-analysis'),
    ),
    (method, args) => core.invoke(method, args),
  );
  const mixSource = (identity: string, duration: number, input: string): MixSource => ({
    identity,
    duration,
    file: async (signal, ready) => {
      signal.throwIfAborted();
      const stream = streams.stream(input);
      if (!stream) return realpath(input);
      // A file already on disk can be looked up in the analysis cache at once.
      if (!stream.materializedFile) await ready;
      const file = await stream.materialize(signal);
      // AutoMix already has the complete audio, including what the transition will skip.
      if (!signal.aborted) void measureOne(stream, file);
      return file;
    },
  });
  let closed = false;
  let restart = Promise.resolve();
  let watcher: FSWatcher | null = null;
  if (!app.isPackaged) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    watcher = watch(native, (_event, file) => {
      if (file !== basename(built)) return;
      if (timer) clearTimeout(timer);
      // Wait for the linker to finish writing before copying the new binary.
      timer = setTimeout(() => {
        restart = restart
          .then(async () => {
            if (closed) return;
            await core.close();

            await copyCore();
            core = createCore();
            console.log('[local-core] restarted with the rebuilt binary');
            for (const window of BrowserWindow.getAllWindows()) window.webContents.reload();
          })
          .catch(console.error);
      }, 500);
    });
  }
  const streams = await StreamServer.start();
  const prefetched = new PrefetchSlot(1);
  const nearby = new PrefetchSlot(3);
  const recent = new Map<string, AudioStream>();
  let warming = new AbortController();
  // Songs already saved in the chosen folder are found once it answers; a dead one is not waited for.
  const cacheReady = Promise.race([checkCache(), sleep(CACHE_WAIT_MS, undefined, { ref: false })]);
  interface Upgrade {
    controller: AbortController;
    background: boolean;
    waiters: Set<(stream: AudioStream | null) => void> | null;
  }
  const upgrades = new Map<string, Upgrade>();
  const failedChecks = new Map<string, number>();
  // Skipped songs must not keep downloading ahead of the current one: the cache writes one at a time.
  const cancelUpgrades = (except?: string) => {
    for (const [key, { controller }] of upgrades) {
      if (key === except) continue;
      controller.abort();
      upgrades.delete(key);
    }
  };
  const remember = (url?: string) => {
    const stream = url && streams.stream(url);
    if (!stream || !stream.reusable || stream.materializedFile) return;
    recent.delete(stream.cacheKey);
    recent.set(stream.cacheKey, stream.fork());
    if (recent.size > 2) recent.delete(recent.keys().next().value!);
  };
  const fill = async (stream: AudioStream, signal?: AbortSignal) => {
    try {
      await stream.materialize(signal);
    } catch (error) {
      if (!signal?.aborted && !(error instanceof Error && error.name === 'AbortError'))
        console.warn('缓存音频失败', error);
    }
  };
  const playing = (url?: string) => {
    warming.abort();
    const stream = url ? streams.stream(url)! : null;
    cancelUpgrades(stream?.cacheKey);
    if (!stream) return;
    stream.markPlayed();
    void fill(stream);
  };
  const streamSources = new WeakMap<AudioStream, OnlineTrack>();
  // The candidate file of streams opened from a platform's Dolby candidates.
  const dolbyCandidates = new WeakMap<AudioStream, string>();
  // The renderer shows the quality together with the song, before its audio is loaded. A Dolby
  // candidate is left out: only the decoder can tell whether and how it plays.
  const announcePrepared = (window: BrowserWindow, track: OnlineTrack, stream: AudioStream) => {
    if (dolbyCandidates.has(stream)) return;
    window.webContents.send('local:event', {
      name: 'audio:prepared',
      payload: { path: identity(track), quality: stream.quality } satisfies PreparedAudio,
    });
  };
  let prefetchRevision = 0;
  let nextRequests = Promise.resolve();
  const prefetchKey = (track: OnlineTrack, args: Record<string, unknown>) =>
    `${identity(track)}:${String(args['quality'])}:${args['autoSwitchSource'] === true}:${args['preferDolbyAtmos'] === true}`;
  // The loopback address the native player currently reads; released once playback moves on.
  let currentStream: { identity: string; url: string; source: OnlineTrack } | null = null;
  let queuedStream: {
    identity: string;
    url: string;
    source: OnlineTrack;
    token: string;
    /** Original cover path from the renderer (native receives a local file path for SMTC). */
    coverPath?: string | null;
    /** Metadata with a cover downloaded after queueing, applied once the track becomes current. */
    artwork?: Promise<GaplessSong | null>;
  } | null = null;
  // The previous track's address while its crossfade tail still decodes; native retires it.
  let retiringStream: { url: string } | null = null;
  let loadingSession = 0;
  let fallbackSearch = new AbortController();
  let onlineReload = Promise.resolve();
  const identity = (track: OnlineTrack) => `online://${track.provider}/${track.id}`;
  // Loudness belongs to what is actually heard: the source track, the platform file and its
  // content version, so a file replaced under the same name is measured again.
  const streamLoudnessKey = (stream: AudioStream) =>
    // The version is encoded, so the last '@' always separates it (an ETag may contain one).
    `${identity(streamSources.get(stream)!)}#${stream.file}@${encodeURIComponent(stream.version)}`;
  const onlineLoudness = (url: string) => {
    const stream = streams.stream(url)!;
    return { loudness_key: streamLoudnessKey(stream), platform_loudness: stream.loudness };
  };
  // Prefetch measures missing data. AutoMix can verify platform data from its complete file.
  // Native Atmos is never measured.
  let measurement = new AbortController();
  const measuringKeys = new Set<string>();
  const measureOne = async (stream: AudioStream, preparedFile?: string) => {
    if (!core.volumeBalance || dolbyCandidates.has(stream) || (!preparedFile && stream.loudness))
      return;
    const { signal } = measurement;
    const cache = stream.cache!;
    const key = streamLoudnessKey(stream);
    if (measuringKeys.has(key)) return;
    measuringKeys.add(key);
    // Keep a complete file available even if AutoMix retires the stream during measurement.
    let file = preparedFile;
    if (file) cache.pin(file);
    try {
      const stored = (await core.invoke('loudness.get', { key })) as { measured?: boolean };
      if (stored.measured) return;
      signal.throwIfAborted();
      if (!file) {
        file = await stream.materialize(signal);
        cache.pin(file);
      }
      signal.throwIfAborted();
      await core.invoke('loudness.measure', { key, path: file });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        console.error('Failed to measure the online song', error);
    } finally {
      if (file) cache.release(file);
      measuringKeys.delete(key);
    }
  };
  // One song at a time, so measuring holds at most one cached file; a newer prefetch replaces
  // any still waiting.
  let measuring = false;
  let waiting: AudioStream | null = null;
  const measureAhead = async (stream: AudioStream) => {
    waiting = stream;
    if (measuring) return;
    measuring = true;
    try {
      while (waiting) {
        const next: AudioStream = waiting;
        waiting = null;
        await measureOne(next);
      }
    } finally {
      measuring = false;
    }
  };
  const openStream = async (
    track: OnlineTrack,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    playback?: Promise<void>,
  ) => {
    signal?.throwIfAborted();
    const quality = args['quality'] as OnlineQuality;
    const account = (await accounts.accounts(false)).find(
      (item) => item.provider === track.provider,
    )!;
    const preferDolby =
      args['preferDolbyAtmos'] === true &&
      (args['preserveState'] !== true || args['switchDolby'] === true) &&
      track.provider !== 'kugou';
    const tried = (args['dolbyTried'] as string[] | undefined) ?? [];
    signal?.throwIfAborted();
    const key = audioCache.key(identity(track), quality, preferDolby, account.user_id);
    const target = preferDolby ? dolbySourceQuality : quality;
    const manual = args['switchQuality'] === true || args['switchDolby'] === true;
    const tagged = (stream: AudioStream | null) => {
      if (stream) {
        streamSources.set(stream, track);
        if (stream.quality === dolbySourceQuality) dolbyCandidates.set(stream, stream.file);
      }
      return stream;
    };
    const findSaved = (cache: AudioFileCache) =>
      AudioStream.fromCache(cache, key, signal, ({ file, quality: saved }, requestSignal) =>
        saved === dolbySourceQuality ? refreshDolby(file, requestSignal) : resolve(requestSignal),
      )
        .catch(async (error) => {
          signal?.throwIfAborted();
          console.warn('读取音频缓存失败', error);
          await checkCache();
          return null;
        })
        .then(tagged);
    let searched: AudioFileCache | undefined;
    // The saved song, when its folder did not answer in time.
    let late: Promise<AudioStream | null> | undefined;
    const reuse = async () => {
      if (account.expired || args['bypassCache'] || tried.length) return null;
      const current = currentStream && streams.stream(currentStream.url);
      const queued = queuedStream && streams.stream(queuedStream.url);
      const usable = (stream: AudioStream) =>
        stream.cache === audioCache &&
        stream.reusable &&
        (stream.materializedFile !== null ||
          !stream.needsQualityCheck(target, account.loginAt, manual));
      const previous = recent.get(key);
      if (previous && (!previous.fresh || !usable(previous))) recent.delete(key);
      const active = [current, queued].find((stream) => stream?.cacheKey === key && usable(stream));
      if (active) return tagged(active.fork(signal));
      const cache = (searched = audioCache);
      const saved = findSaved(cache);
      const answer =
        cache.directory === defaultCacheDirectory
          ? await saved
          : await Promise.race([saved, sleep(CACHE_WAIT_MS, undefined, { ref: false })]);
      if (answer === undefined) {
        late = saved;
        leaveCache(cache);
      }
      return answer ?? tagged(recent.get(key)?.fork(signal) ?? null);
    };
    let fallback: AudioStream | null = null;

    const resolve = (requestSignal?: AbortSignal) =>
      accounts.withSession(track.provider, (credentials) =>
        resolveAudio(track, quality, credentials, requestSignal),
      );
    const resolveDolby = async (requestSignal?: AbortSignal) =>
      resolveDolbyAudio(track, await accounts.catalogCredentials(track.provider), requestSignal);
    // The same host is preferred; the CDN list can change between refreshes, and the stream itself
    // rejects a different file size.
    const refreshDolby = async (file: string, requestSignal: AbortSignal, key?: string) => {
      const fresh = await resolveDolby(requestSignal);
      const refreshed =
        fresh.find((candidate) => dolbyCandidateKey(candidate) === key) ??
        fresh.find((candidate) => dolbyCandidateFile(candidate) === file);
      if (!refreshed) throw new Error('平台未提供原杜比音源');
      return refreshed;
    };
    const remote = async (saved?: AudioStream, attemptSignal = signal) => {
      const open = async (
        spec: OnlineStream,
        refresh: (signal: AbortSignal) => Promise<OnlineStream>,
      ) => {
        // Decoder failures are transient. Do not remember a stereo retry as the Dolby choice.
        const resourceKey =
          tried.length && spec.quality !== dolbySourceQuality
            ? audioCache.key(identity(track), quality, false, account.user_id)
            : key;
        const stream = new AudioStream(spec, refresh, attemptSignal, audioCache, resourceKey);
        try {
          await stream.open(!!saved);
          streamSources.set(stream, track);
          return stream;
        } catch (error) {
          stream.close();
          throw error;
        }
      };
      let dolbyFailed = false;
      if (preferDolby) {
        const failed = (error: unknown) => {
          attemptSignal?.throwIfAborted();
          dolbyFailed = true;
          console.debug('杜比音源读取失败', {
            track: identity(track),
            error: error instanceof Error ? error.name : 'Error',
          });
        };
        const candidates = await resolveDolby(attemptSignal).catch((error: unknown) => {
          failed(error);
          return [];
        });
        for (const spec of candidates) {
          const file = dolbyCandidateFile(spec);
          if (tried.includes(file)) continue;
          const key = dolbyCandidateKey(spec);
          try {
            const stream = await open(spec, (requestSignal) =>
              refreshDolby(file, requestSignal, key),
            );
            dolbyCandidates.set(stream, file);
            return stream;
          } catch (error) {
            failed(error);
          }
        }
      }
      const stereo = await resolve(attemptSignal);
      if (saved && qualityRank(stereo.quality ?? '') <= qualityRank(saved.quality)) return saved;
      if (dolbyFailed && !tried.length) stereo.temporaryFallback = true;
      return open(stereo, resolve);
    };
    const sameAccount = async () => {
      const current = (await accounts.accounts(false)).find(
        (item) => item.provider === track.provider,
      );
      return (
        !!current &&
        !current.expired &&
        current.user_id === account.user_id &&
        current.loginAt === account.loginAt
      );
    };
    // A decoder can use the first range immediately. Its fork follows the load's cancellation
    // and shares its subsequent reads with the normal prefetch/playback cache writer.
    const deliver = (task: Upgrade, stream: AudioStream | null) => {
      const waiters = task.waiters;
      task.waiters = null;
      if (!waiters?.size) return false;
      for (const accept of waiters) accept(stream);
      return true;
    };
    const checkQuality = async (saved: AudioStream, path: string, task: Upgrade) => {
      const stop = task.controller.signal;
      const candidate = await remote(saved, stop).catch(async (error: unknown) => {
        stop.throwIfAborted();
        deliver(task, null);
        // Offline attempts only need the short in-memory cooldown. A provider refusal
        // must survive a restart without advancing the normal quality backoff.
        if (!net.isOnline()) throw error;
        if (await sameAccount()) await saved.recordMiss(path, stop, true);
        console.warn('音质检查失败', error);
        return null;
      });
      if (!candidate) return;
      try {
        stop.throwIfAborted();
        if (!(await sameAccount()) || saved.cache !== audioCache || saved.cache.isRetired(path))
          return;
        stop.throwIfAborted();
        if (candidate === saved) {
          deliver(task, null);
          await saved.recordMiss(path, stop);
        } else if (!deliver(task, candidate)) {
          await candidate.materialize(stop);
        }
      } finally {
        if (candidate !== saved) candidate.close();
      }
    };
    try {
      const cached = await reuse();
      signal?.throwIfAborted();
      if (!cached) return await remote();
      const path = cached.materializedFile;
      if (!path || args['probeOnly'] || !cached.needsQualityCheck(target, account.loginAt, manual))
        return cached;
      const failed = failedChecks.get(key);
      if (!manual && failed && failed >= (account.loginAt ?? 0) && Date.now() - failed < 30_000)
        return cached;

      let task = upgrades.get(key);
      if (!task && !closed) {
        const controller = new AbortController();
        const upgrade: Upgrade = { controller, background: false, waiters: new Set() };
        task = upgrade;
        upgrades.set(key, upgrade);
        failedChecks.delete(key);
        void checkQuality(cached, path, upgrade)
          .catch((error: unknown) => {
            if (controller.signal.aborted) return;
            const at = Date.now();
            failedChecks.set(key, at);
            setTimeout(() => {
              if (failedChecks.get(key) === at) failedChecks.delete(key);
            }, 30_000).unref();
            console.warn('后台音质检查失败', error);
          })
          .finally(() => {
            deliver(upgrade, null);
            if (upgrades.get(key) === upgrade) upgrades.delete(key);
          });
      }
      if (!task?.waiters) return cached;
      if (!playback && !manual) {
        task.background = true;
        return cached;
      }
      const { controller, waiters } = task;
      const ready = Promise.withResolvers<AudioStream | null>();
      const accept = (stream: AudioStream | null) => {
        if (waiters.delete(accept)) ready.resolve(stream ? tagged(stream.fork(signal)) : null);
      };
      const cancel = () => {
        accept(null);
        if (!waiters.size && !task.background) {
          controller.abort();
          if (upgrades.get(key) === task) upgrades.delete(key);
        }
      };
      const useCached = () => {
        if (!waiters.has(accept)) return;
        task.background = true;
        accept(null);
      };
      waiters.add(accept);
      signal?.addEventListener('abort', cancel, { once: true });
      const deadline = manual ? setTimeout(useCached, 1500) : undefined;
      if (playback) void playback.then(useCached);
      const upgraded = await ready.promise;
      clearTimeout(deadline);
      signal?.removeEventListener('abort', cancel);
      signal?.throwIfAborted();
      if (upgraded) {
        cached.close();
        return upgraded;
      }
      if (cached.retired) {
        cached.close();
        return (await findSaved(audioCache)) ?? (await remote());
      }
      return cached;
    } catch (error) {
      signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      const denied = /^(?:AUDIO_RESTRICTED|SESSION_EXPIRED):|HTTP (?:401|403)\b/.test(message);
      while (!denied) {
        if (!fallback && late) {
          // Without the platform, the song is worth waiting for.
          const saved = late;
          late = undefined;
          fallback = await saved;
        } else if (!fallback && searched) {
          // The default may only be standing in for a folder that has yet to answer, or a new
          // version may have been saved.
          await cacheCheck;
          fallback = await findSaved(audioCache);
        }
        if (!fallback || !(await sameAccount())) break;
        signal?.throwIfAborted();
        const local: AudioStream = fallback;
        fallback = null;
        if (!local.retired) {
          return local;
        }
        local.close();
      }
      throw new Error(`AUDIO_UNAVAILABLE: ${message}`, { cause: error });
    } finally {
      fallback?.close();
      void late?.then(
        (stream) => stream?.close(),
        () => {},
      );
    }
  };
  const releaseCurrent = () => {
    remember(currentStream?.url);
    streams.release(currentStream?.url);
    currentStream = null;
  };
  const releaseQueued = () => {
    remember(queuedStream?.url);
    streams.release(queuedStream?.url);
    queuedStream = null;
  };
  const releaseRetiring = () => {
    streams.release(retiringStream?.url);
    retiringStream = null;
  };
  const seeks = new SeekQueue(
    (position, session) => core.invoke('audio.seek', { position, session }) as Promise<number>,
  );
  const superseded = 'CANCELLED: 音频加载请求已被替代';
  // Loads fail before any audio is heard; the main process sees every such failure, including
  // online source resolution that never reaches the native player.
  const recordingLoadFailure = async <T>(
    args: Record<string, unknown>,
    path: string,
    load: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await load();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (args['history'] && !message.startsWith('CANCELLED:')) {
        const native = /^([A-Z_]+): /.exec(message);
        core
          .invoke('history.recordPlaybackError', {
            session: args['session'],
            path,
            code: native?.[1] ?? 'ONLINE_SOURCE',
            message,
            history: args['history'],
          })
          .catch(console.error);
      }
      throw error;
    }
  };
  const coverFile = async (
    url: string,
    cacheOnly = false,
    allowFallback = cacheOnly,
  ): Promise<string | null> => {
    // The same original as the now-playing cover, so both share one cached file.
    for (const candidate of onlineArtworkCandidates(url, undefined, allowFallback)) {
      // Keep the supplied spelling for older disk entries keyed by a protocol-relative URL.
      const value = url.startsWith('//') && candidate === `https:${url}` ? url : candidate;
      const result = await cacheCover(data, value, cacheOnly).catch(() => null);
      if (result && 'path' in result) return join(data, result.path);
    }
    return null;
  };
  const allowed = new Set<string>(LOCAL_METHODS);
  const sender = (event: Electron.IpcMainInvokeEvent) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted frame');
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('Unknown desktop window');
    return window;
  };
  ipcMain.handle(
    'online:prefetch',
    async (
      event,
      track: OnlineTrack | null,
      quality: unknown,
      autoSwitchSource: unknown,
      preferDolbyAtmos: unknown,
    ) => {
      const window = sender(event);
      const revision = ++prefetchRevision;
      if (!track) {
        prefetched.clear();
        await core.invoke('audio.prepare', { path: '' });
        return true;
      }
      await cacheReady;
      if (revision !== prefetchRevision) return false;
      const args = { quality, autoSwitchSource, preferDolbyAtmos };
      const target = prefetchKey(track, args);
      const stream = await prefetched.prepare(target, async (signal, playback) => {
        const warmed = nearby.take(target, signal, playback);
        if (warmed) return warmed;
        const stream = await loadWithFallback(track, {
          enabled: autoSwitchSource === true,
          check: () => signal.throwIfAborted(),
          providers: async () =>
            (await accounts.accounts(false))
              .filter((account) => account.connected && !account.expired)
              .map((account) => account.provider),
          search: async (provider, keyword) => {
            const result = await catalog(
              'search',
              provider,
              keyword.slice(0, 500),
              1,
              await accounts.catalogCredentials(provider),
              signal,
            );
            return (result as { items: OnlineTrack[] }).items;
          },
          load: (source) => openStream(source, args, signal, playback),
        });
        if (signal.aborted) {
          stream.close();
          signal.throwIfAborted();
        }
        return stream;
      });
      if (revision !== prefetchRevision) return false;
      announcePrepared(window, track, stream);
      try {
        const prepared = await core.invoke('audio.prepare', { path: streams.register(stream) });
        if (currentStream?.identity !== identity(track)) void fill(stream);
        void measureAhead(stream);
        return prepared;
      } catch (error) {
        if (revision === prefetchRevision) prefetched.clear();
        throw error;
      }
    },
  );
  ipcMain.handle('online:cover', (event, url: unknown, cacheOnly: unknown) => {
    sender(event);
    if (typeof url !== 'string' || url.length > 2048) throw new Error('无效封面地址');
    return cacheCover(data, url, cacheOnly === true);
  });
  ipcMain.handle(
    'online:video-cover',
    (event, provider: unknown, songId: unknown, albumId: unknown, shape: unknown) => {
      sender(event);
      if (provider !== 'qq' && provider !== 'netease' && provider !== 'kugou') return null;
      if (shape !== 'square' && shape !== 'portrait') throw new Error('无效视频封面形状');
      const id = provider === 'netease' ? songId : albumId;
      const pattern = provider === 'qq' ? /^[A-Za-z0-9]{1,32}$/ : /^\d{1,20}$/;
      if (typeof id !== 'string' || !pattern.test(id)) return null;
      const key = `${provider}:${id}:${shape}`;
      const pending = videoCovers.get(key);
      if (pending) return pending;
      const work = cacheVideoCover(data, provider, id, shape, () =>
        accounts.catalogCredentials(provider),
      ).finally(() => videoCovers.delete(key));
      videoCovers.set(key, work);
      return work;
    },
  );
  ipcMain.handle('local:invoke', async (event, method: string, args: Record<string, unknown>) => {
    const window = sender(event);
    if (!allowed.has(method) || typeof args !== 'object' || args === null || Array.isArray(args))
      throw new Error('Invalid local request');
    if (method === 'file.readText') {
      if (typeof args['path'] !== 'string' || !selected.has(await realpath(args['path'])))
        throw new Error('Choose this file using the file dialog first');
    }
    if (method === 'library.updateSongDetails' || method === 'library.updateAlbumDetails') {
      const request = args['request'] as Record<string, unknown> | undefined;
      for (const key of ['video_artwork_source_path', 'portrait_video_artwork_source_path']) {
        const source = request?.[key];
        if (typeof source === 'string' && !selected.has(await realpath(source)))
          throw new Error('请先在文件选择器中选择视频封面');
      }
    }
    if (method === 'audio.beginLoad') {
      mixer.invalidate();
      warming.abort();
      fallbackSearch.abort();
      fallbackSearch = new AbortController();
      loadingSession = (await core.invoke(method, args)) as number;
      seeks.setSession(loadingSession);
      return loadingSession;
    }
    if (method === 'library.refreshOnlineSong') {
      const previous = args['track'] as OnlineTrack;
      const provider = musicProvider(previous.provider);
      const track = await accounts.withSession(provider, (credentials) =>
        refreshTrack(previous, credentials),
      );
      return core.invoke('library.registerOnline', {
        refresh: true,
        song: {
          path: identity(track),
          online: track,
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration: track.duration,
          cover_path: track.cover || null,
          track_number: track.track_number,
          disc_number: track.disc_number,
        },
      });
    }
    if (method === 'audio.setAutoMix') {
      const mode = args['mode'];
      if (mode !== 'conservative' && mode !== 'standard' && mode !== 'aggressive')
        throw new Error('Invalid AutoMix mode');
      const result = await core.invoke(method, args);
      mixer.setMode(mode);
      mixer.setEnabled(args['enabled'] === true);
      return result;
    }
    if (method === 'audio.seek') {
      const position = await seeks.request(args['position'] as number, args['session'] as number);
      mixer.refresh();
      return position;
    }
    if (method === 'audio.queueNext') {
      const task = nextRequests.then(async () => {
        try {
          const song = args['song'] as GaplessSong | null;
          if (
            song &&
            queuedStream &&
            (queuedStream.token !== args['token'] || queuedStream.identity !== song?.path)
          ) {
            const cleared = await core.invoke('audio.queueNext', {
              session: args['session'],
              token: '',
              path: '',
            });
            if (!cleared) return false;
            releaseQueued();
          }
          if (song?.online) {
            if (!queuedStream) {
              const track = song.online;
              const task = prefetched.take(prefetchKey(track, args));
              if (!task) return false;
              const stream = await task;
              stream.adopt();
              queuedStream = {
                token: args['token'] as string,
                identity: song.path,
                url: streams.register(stream),
                source: streamSources.get(stream) ?? track,
              };
            }
            queuedStream.coverPath = song.cover_path ?? (song.online.cover || null);
          }
          if (song?.online) await core.invoke('library.registerOnline', { song });
          const path = song?.online ? queuedStream!.url : (song?.path ?? '');
          if (!song?.online && path.includes('://')) throw new Error('Invalid local audio path');
          const originalCover = song?.online
            ? await coverFile(song.online.cover, true, false)
            : null;
          const cover =
            originalCover ?? (song?.online ? await coverFile(song.online.cover, true, true) : null);
          if (song?.online?.cover && !originalCover && queuedStream) {
            queuedStream.artwork ??= coverFile(song.online.cover).then((path) =>
              path && path !== cover ? { ...song, cover_path: path } : null,
            );
          }
          const result = await core.invoke('audio.queueNext', {
            ...args,
            path,
            identity: song?.path,
            ...(song?.online && onlineLoudness(path)),
            metadata: song?.online ? { ...song, cover_path: cover } : song,
            duration: song?.duration ?? 0,
            quality: song?.online ? streams.stream(path)!.quality : '',
          });
          if ((!song && result) || (!result && queuedStream?.token === args['token'])) {
            releaseQueued();
          }
          if (result)
            mixer.setNext(
              String(args['token']),
              song ? mixSource(song.path, song.duration ?? 0, path) : null,
            );
          return result;
        } catch (error) {
          if (queuedStream && queuedStream.token === args['token']) {
            releaseQueued();
          }
          throw error;
        }
      });
      nextRequests = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    }
    if (method === 'audio.warm') {
      warming.abort();
      warming = new AbortController();
      const { signal } = warming;
      const targets = (args['targets'] as NearbyTrack[]).slice(0, 3).map(({ track, quality }) => {
        const options = {
          quality,
          autoSwitchSource: args['autoSwitchSource'],
          preferDolbyAtmos: args['preferDolbyAtmos'],
        };
        return { track, options, key: prefetchKey(track, options) };
      });
      nearby.retain(new Set(targets.map((target) => target.key)));
      const warm = async () => {
        const ready: AudioStream[] = [];
        for (const { key, track, options } of targets) {
          if (signal.aborted) return;
          try {
            await audioCache.idle();
            if (signal.aborted) return;
            const stream = await nearby.prepare(key, (stop, playback) =>
              openStream(track, options, stop, playback),
            );
            if (signal.aborted) return;
            announcePrepared(window, track, stream);
            await stream.warmHead(signal);
            ready.push(stream);
          } catch (error) {
            if (!signal.aborted) console.warn('相邻歌曲预取失败', error);
          }
        }
        for (const stream of ready) {
          if (signal.aborted) return;
          await fill(stream, signal);
        }
      };
      void warm().catch(console.error);
      return true;
    }
    if (method === 'audioCache.location') return cacheLocation();
    if (method === 'audioCache.status') {
      await checkCache();
      return cacheStatus();
    }
    if (method === 'audioCache.setLimit') {
      const limit = AUDIO_CACHE_LIMITS.find((value) => value === args['limit']);
      if (!limit) throw new Error('Invalid audio cache limit');
      cacheLimit = limit * 1024 ** 3;
      await limitCache();
      return cacheStatus();
    }
    if (method === 'audioCache.clear') {
      await checkCache();
      await audioCache.clear();
      return cacheStatus();
    }
    if (method === 'audioCache.chooseDirectory') {
      const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
      const [folder] = result.filePaths;
      if (!result.canceled && folder)
        await switchCache(basename(folder) === CACHE_FOLDER ? folder : join(folder, CACHE_FOLDER));
      return cacheStatus();
    }
    if (method === 'audioCache.resetDirectory') {
      await switchCache(defaultCacheDirectory);
      return cacheStatus();
    }
    if (method === 'audio.prefetch') {
      const path = args['path'];
      if (typeof path !== 'string' || path.includes('://'))
        throw new Error('Invalid local audio path');
      return core.invoke('audio.prepare', { path });
    }
    if (method === 'audio.stop' || method === 'audio.load' || method === 'audio.play') {
      mixer.invalidate();
      if (method === 'audio.stop') {
        warming.abort();
        nearby.clear();
        fallbackSearch.abort();
      }
      // Loopback stream addresses are issued only by audio.online below.
      if (typeof args['path'] === 'string' && args['path'].includes('://'))
        throw new Error('Invalid local audio path');
      if (method === 'audio.stop' || args['session'] === loadingSession) releaseCurrent();
      if (method !== 'audio.stop' && args['session'] === loadingSession) cancelUpgrades();
      const result = await recordingLoadFailure(args, String(args['path']), () =>
        core.invoke(method, args),
      );
      if (method !== 'audio.stop') {
        const snapshot = result as {
          session_id: number;
          path: string;
          duration: number | null;
          position: number;
        };
        mixer.setCurrent(
          snapshot.session_id,
          mixSource(snapshot.path, snapshot.duration ?? 0, String(args['path'])),
          snapshot.position,
        );
      }
      return result;
    }
    if (method === 'audio.details') {
      const track = args['track'] as OnlineTrack;
      const current = currentStream?.identity === identity(track) ? currentStream : null;
      // Playback has already verified the current stream; others are probed here.
      for (const dolbyTried: string[] = []; ;) {
        const stream = current
          ? null
          : await openStream(track, { ...args, dolbyTried, probeOnly: true });
        const url = current?.url ?? streams.register(stream!);
        const dolbyFile = stream && dolbyCandidates.get(stream);
        try {
          const probed = core.invoke('stream.details', { url }) as Promise<
            OnlineAudioDetails & { dolby_joc: boolean }
          >;
          // As in playback, a Dolby candidate that cannot be probed or is not JOC gives way to
          // the next one.
          const details = dolbyFile ? await probed.catch(() => null) : await probed;
          if (!details) {
            dolbyTried.push(dolbyFile!);
            continue;
          }
          const { dolby_joc: joc, ...info } = details;
          if (dolbyFile && !joc) {
            dolbyTried.push(dolbyFile);
            continue;
          }
          return {
            ...info,
            source_provider: current?.source.provider ?? track.provider,
            source_path: identity(current?.source ?? track),
            size: info.size || streams.stream(url)!.size,
            duration: info.duration || track.duration,
            quality: streams.stream(url)!.quality,
            bit_depth: info.bit_depth || null,
          };
        } finally {
          if (!current) streams.release(url);
        }
      }
    }
    if (method === 'audio.online') {
      const track = args['track'] as OnlineTrack;
      const signal = fallbackSearch.signal;
      const preserveState = args['preserveState'] === true;
      const load = async () => {
        await cacheReady;
        if (preserveState && (args['session'] !== loadingSession || signal.aborted)) return null;
        const current =
          preserveState && currentStream?.identity === identity(track) ? currentStream : null;
        const stream = current && streams.stream(current.url);
        if (stream) {
          const dolby = dolbyCandidates.has(stream);
          if (args['switchDolby'] === true ? dolby === (args['preferDolbyAtmos'] === true) : dolby)
            return null;
        }
        const source = current?.source ?? track;
        return recordingLoadFailure(args, identity(track), () =>
          loadWithFallback(track, {
            enabled: args['autoSwitchSource'] === true && !preserveState,
            check: () => {
              if (args['session'] !== loadingSession || signal.aborted) throw new Error(superseded);
            },
            providers: async () =>
              (await accounts.accounts(false))
                .filter((account) => account.connected && !account.expired)
                .map((account) => account.provider),
            search: async (provider, keyword) => {
              const result = await catalog(
                'search',
                provider,
                keyword.slice(0, 500),
                1,
                await accounts.catalogCredentials(provider),
                signal,
              );
              return (result as { items: OnlineTrack[] }).items;
            },
            load: (candidate) =>
              loadOnline(track, args, candidate === track ? source : candidate, signal),
          }),
        );
      };
      if (!preserveState) return load();
      // Reloads share the native session. A later request must inspect the stream left by the
      // previous one, especially when the Dolby switch is toggled twice in quick succession.
      const reload = onlineReload.then(load);
      onlineReload = reload.then(
        () => undefined,
        () => undefined,
      );
      return reload;
    }
    if (method === 'audio.setVolumeBalance') {
      if (args['enabled'] !== true) {
        measurement.abort();
        measurement = new AbortController();
        return core.invoke(method, args);
      }
      const result = await core.invoke(method, args);
      for (const url of [currentStream?.url, queuedStream?.url]) {
        const stream = url && streams.stream(url);
        if (stream && stream.materializedFile) void measureOne(stream, stream.materializedFile);
      }
      return result;
    }
    return core.invoke(method as LocalMethod, args);
  });
  const loadOnline = async (
    track: OnlineTrack,
    args: Record<string, unknown>,
    source = track,
    signal?: AbortSignal,
  ) => {
    const session = args['session'];
    const key = identity(track);
    if (session !== loadingSession || !session || signal?.aborted) throw new Error(superseded);
    const artwork = { path: null as string | null };
    const cover = track.cover
      ? coverFile(track.cover, true, false)
          .then(async (original) => {
            if (original) return original;
            // Publish any cached thumbnail immediately for SMTC while fetching the original.
            artwork.path = await coverFile(track.cover, true, true);
            return (await coverFile(track.cover)) ?? artwork.path;
          })
          .then((path) => {
            artwork.path = path;
            return path;
          })
      : Promise.resolve(null);
    const cached =
      args['preserveState'] === true || source !== track
        ? null
        : (prefetched.take(prefetchKey(track, args), signal) ??
          nearby.take(prefetchKey(track, args), signal));
    let usingPrefetchedStream = cached !== null;
    let stream: AudioStream;
    try {
      stream = await (cached?.catch((error: unknown) => {
        usingPrefetchedStream = false;
        if (session !== loadingSession || signal?.aborted) throw error;
        return openStream(source, args, signal);
      }) ?? openStream(source, args, signal));
    } catch (error) {
      if (session !== loadingSession || signal?.aborted)
        throw new Error(superseded, { cause: error });
      throw error;
    }
    if (session !== loadingSession || signal?.aborted) {
      stream.close();
      throw new Error(superseded);
    }
    if (
      args['switchDolby'] === true &&
      args['preferDolbyAtmos'] === true &&
      !dolbyCandidates.has(stream)
    ) {
      // An unsupported song can keep playing its current ordinary stream.
      stream.close();
      return null;
    }
    source = streamSources.get(stream)!;
    let position = 0;
    let autoplay = args['autoplay'] === true;
    if (args['preserveState'] === true) {
      const snapshot = (await core.invoke('audio.snapshot')) as {
        session_id: number;
        path: string;
        position: number;
        status: string;
      };
      if (snapshot.session_id !== session || snapshot.path !== key) {
        stream.close();
        throw new Error(superseded);
      }
      position = snapshot.position;
      autoplay = snapshot.status === 'playing';
    }
    const metadata = args['metadata'] as Record<string, unknown> | undefined;
    let loadedCoverPath: string | null = null;
    const play = async (url: string) => {
      if (session !== loadingSession || signal?.aborted) throw new Error(superseded);
      loadedCoverPath = artwork.path;
      // Keep cancellation bound while the native decoder is still opening the input.
      // The previous stream remains alive until the switch and history settlement finish.
      const snapshot = await core.invoke(autoplay ? 'audio.play' : 'audio.load', {
        path: url,
        quality: streams.stream(url)!.quality,
        position,
        identity: key,
        ...onlineLoudness(url),
        duration: source.duration,
        metadata: metadata && { ...metadata, cover_path: loadedCoverPath },
        session,
        history: args['history'],
      });
      if (session !== loadingSession || signal?.aborted) throw new Error(superseded);
      streams.stream(url)!.adopt();
      return snapshot;
    };
    let url = streams.register(stream);
    let snapshot: unknown;
    const dolbyTried: string[] = [];
    for (let retried = false; ;) {
      try {
        snapshot = await play(url);
        break;
      } catch (error) {
        const cachedPath = stream.materializedFile;
        streams.release(url);
        if (session !== loadingSession || signal?.aborted) throw error;
        if (!(error instanceof Error && error.message.startsWith('DECODE:'))) throw error;
        // The retry goes online, so it does not depend on the cache.
        if (cachedPath)
          await Promise.race([
            stream.cache!.invalidate(cachedPath).catch(console.warn),
            sleep(CACHE_WAIT_MS, undefined, { ref: false }),
          ]);
        recent.delete(stream.cacheKey);
        const dolbyFile = dolbyCandidates.get(stream);
        // A Dolby candidate that cannot decode (or is not JOC) moves on to the next candidate,
        // then to the selected quality; an expired prefetch is retried once.
        if (dolbyFile === undefined && (retried || (!cachedPath && !usingPrefetchedStream)))
          throw error;
        retried = true;
        if (dolbyFile !== undefined) dolbyTried.push(dolbyFile);
        stream = await openStream(source, { ...args, dolbyTried, bypassCache: true }, signal);
        url = streams.register(stream);
      }
    }
    releaseCurrent();
    currentStream = { identity: key, url, source };
    playing(url);
    mixer.setCurrent(Number(session), mixSource(key, source.duration, url), position);
    void cover
      .then(async (path) => {
        if (
          !path ||
          path === loadedCoverPath ||
          !metadata ||
          session !== loadingSession ||
          currentStream?.url !== url
        )
          return;
        await core.invoke('audio.metadata', {
          session,
          metadata: { ...metadata, cover_path: path },
        });
      })
      .catch(console.error);
    return snapshot;
  };
  ipcMain.handle('local:dialog', async (event, options: FileDialogOptions = {}) => {
    const window = sender(event);
    if (typeof options !== 'object' || options === null) throw new Error('Invalid dialog options');
    const result = await dialog.showOpenDialog(window, {
      ...(options.title ? { title: options.title } : {}),
      properties: [
        options.directory ? 'openDirectory' : 'openFile',
        ...(options.multiple ? ['multiSelections' as const] : []),
      ],
      ...(options.filters ? { filters: options.filters } : {}),
    });
    if (result.canceled || !result.filePaths.length) return null;
    for (const file of result.filePaths) selected.add(await realpath(file));
    return options.multiple ? result.filePaths : result.filePaths[0];
  });
  ipcMain.handle('local:directories', (event) => {
    sender(event);
    return { data, cache: data };
  });
  ipcMain.handle('local:resource', async (event, file: string, thumbnail?: number) => {
    sender(event);
    if (typeof file !== 'string' || !file || file.includes('://'))
      throw new Error('Invalid local resource path');
    const resolved = await realpath(isAbsolute(file) ? file : join(data, file));
    const inside = relative(dataRoot, resolved);
    const isManaged = inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
    const extension = extname(resolved).toLowerCase();
    const managedVideo =
      inside.startsWith(`artwork${sep}`) ||
      inside.startsWith(`cache${sep}online-video-covers${sep}`);
    const allowedResource = images.has(extension)
      ? isManaged || selected.has(resolved)
      : extension === '.mp4' && (managedVideo || selected.has(resolved));
    if (!allowedResource) throw new Error(`Artwork access denied: ${basename(file)}`);
    let resource = resolved;
    if (
      (thumbnail === 128 || thumbnail === 512 || thumbnail === 768) &&
      images.has(extension) &&
      (dirname(inside) === join('cache', 'artwork') ||
        dirname(inside) === 'artwork' ||
        (dirname(inside) === join('cache', 'online-covers') && extension === '.jpg'))
    ) {
      try {
        resource = (await core.invoke('file.coverThumbnail', {
          path: resolved,
          size: thumbnail,
        })) as string;
        recordCover(data, 'cover-thumbnails', resource);
      } catch (error) {
        console.error('Failed to generate cover thumbnail', error);
      }
    }
    let key = resourceKeys.get(resource);
    if (!key) {
      key = randomUUID();
      resourceKeys.set(resource, key);
      resources.set(key, resource);
    }
    return `cerise-resource://local/${key}`;
  });
  protocol.handle('cerise-resource', async (request) => {
    const url = new URL(request.url);
    const file = url.hostname === 'local' ? resources.get(url.pathname.slice(1)) : undefined;
    if (!file) return new Response('Not found', { status: 404 });
    // 背景与主题取色需要读取封面像素，渲染进程跨源访问时必须带 CORS 头。
    const range = request.headers.get('Range');
    const response = await net.fetch(pathToFileURL(file).href, {
      ...(range ? { headers: { Range: range } } : {}),
    });
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(response.body, { status: response.status, headers });
  });
  return {
    async close() {
      closed = true;
      clearTimeout(cacheRetry);
      cancelUpgrades();
      measurement.abort();
      watcher?.close();
      await restart;
      await mixer.close();
      await core.close();
      warming.abort();
      nearby.clear();
      prefetched.clear();
      await streams.close();
      // A chosen drive that stopped answering must not keep the app open; the next start cleans up.
      await Promise.all(
        [...audioCaches].map(([directory, cache]) =>
          directory === defaultCacheDirectory
            ? cache.settled()
            : Promise.race([cache.settled(), sleep(CACHE_WAIT_MS, undefined, { ref: false })]),
        ),
      );
      await closeCovers(data);
    },
  };
}
