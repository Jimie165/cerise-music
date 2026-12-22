import { createGenreCatalog, type GenreInput } from '@/features/home/genreCatalog';
import { useEffect } from 'react';
import {
  isPersonalizedActive,
  useOnlineMusicSettings,
} from '@/features/online-music/useOnlineMusicSettings';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { personalReader } from '@/features/home/personalCatalog';
import {
  genreInterval,
  resumeTime,
  paused,
  personalRequest,
} from '@/features/home/personalRequests';
import { listenDesktopEvent } from '@/services/eventService';
import type { OnlineTrack } from '@shared/music-catalog';
import type { SongMetadata } from '@/types';

type Label = { genre: string; expires: number };
const day = 86400000;

// Public catalogue metadata only. No account, playlist or listening data is stored here.
function readLabels(key: string) {
  const labels = new Map<string, Label>();
  try {
    const stored = localStorage.getItem(key);
    if (!stored) return labels;
    const entries: unknown = JSON.parse(stored);
    if (Array.isArray(entries))
      for (const pair of entries) {
        if (!Array.isArray(pair)) continue;
        const id: unknown = pair[0];
        const item: unknown = pair[1];
        if (
          typeof id === 'string' &&
          item !== null &&
          typeof item === 'object' &&
          'genre' in item &&
          'expires' in item &&
          typeof item.genre === 'string' &&
          typeof item.expires === 'number' &&
          item.expires > Date.now()
        )
          labels.set(id, { genre: item.genre, expires: item.expires });
      }
  } catch (error) {
    console.warn('无法读取曲风缓存', error);
  }
  return labels;
}

type Job = Pick<OnlineTrack, 'provider' | 'id' | 'album_id'>;
const songKey = (track: Job) => track.provider + '/song/' + track.id;
const albumKey = (track: Job) => track.provider + '/album/' + track.album_id;
const labels = new Map<string, Label>();
const cached = (key: string) => {
  const label = labels.get(key);
  return label && label.expires > Date.now() ? label.genre : undefined;
};

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('personal-genres', 2);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) request.result.createObjectStore('labels', { keyPath: 'id' });
      request.result.createObjectStore('styles', { keyPath: 'id' });
    };
    request.onerror = () => reject(request.error ?? new Error('无法打开曲风缓存'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('labels', 'readwrite');
      const store = tx.objectStore('labels');
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        const value = row.value as Label & { id: string };
        if (value.expires > Date.now()) labels.set(value.id, value);
        else row.delete();
        row.continue();
      };
      // Preserve the original small cache when switching to incremental storage.
      const migrated: string[] = [];
      for (const provider of ['qq', 'netease']) {
        const key = 'personal-genres-v1/' + provider;
        const previous = readLabels(key);
        if (!previous.size) continue;
        for (const [id, label] of previous) store.put({ id: provider + '/' + id, ...label });
        migrated.push(key);
      }
      tx.oncomplete = () => {
        resolve(db);
        for (const key of migrated) localStorage.removeItem(key);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error('无法读取曲风缓存'));
      };
    };
  });
}

const needsLookup = (track: Job) => {
  const genre = cached(songKey(track));
  return (
    genre === undefined ||
    (!genre && track.provider === 'qq' && !!track.album_id && cached(albumKey(track)) === undefined)
  );
};

let revision = 0;
let styles: ReturnType<typeof createGenreCatalog> | undefined;
export const cachedGenreAlbums = (input: GenreInput) => styles?.read(input) ?? [];
export const recordingRevision = () => styles?.recordingRevision ?? 0;
export const preferredCopies = (
  provider: OnlineTrack['provider'],
  songs: SongMetadata[],
  enqueue: boolean,
) => styles?.preferredCopies(provider, songs, enqueue);
export const startMixRecall = (groups: string[][], blocked: SongMetadata[], round: number) =>
  styles?.startMixes(groups, blocked, round);
export const mixMetadata = () => styles?.mixes;
export const stationMetadata = () => styles?.stations;
export const currentGenreAlbums = () => styles?.albums ?? [];
export const candidateGenreRevision = () => revision;
let enqueue: ((track: Job, priority?: boolean) => void) | undefined;

// The home only reads memory. Never wait for a metadata request while ranking.
export function personalGenres(
  songs: SongMetadata[],
  candidates: SongMetadata[],
  saved: ReadonlySet<string> = new Set(),
) {
  const knownPaths = new Set<string>();
  for (const song of songs) {
    if (song.path) knownPaths.add(song.path);
    if (!song.genre?.trim() && song.online?.id) enqueue?.(song.online, false);
  }
  // Prioritize representative tracks from UNSEEN recalled online albums ahead of owned playlists.
  const queuedAlbums = new Set<string>();
  for (const song of candidates) {
    if (song.path && (saved.has(song.path) || knownPaths.has(song.path))) continue;
    const track = song.online;
    if (!song.genre?.trim() && track?.id && track.provider !== 'kugou') {
      const albumKey = track.album_id ? `${track.provider}/${track.album_id}` : track.id;
      if (!queuedAlbums.has(albumKey)) {
        queuedAlbums.add(albumKey);
        enqueue?.(track, true);
      }
    }
  }
  return cachedGenreHints(songs, candidates);
}

export function cachedGenreHints(songs: SongMetadata[], candidates: SongMetadata[]) {
  const result = new Map<string, string>();
  for (const song of currentGenreAlbums())
    if (song.path && song.genre) result.set(song.path, song.genre);
  for (const song of [...songs, ...candidates]) {
    const track = song.online;
    if (!track?.id || !song.path || track.provider === 'kugou') continue;
    const genre = cached(songKey(track)) || cached(albumKey(track));
    if (genre) result.set(song.path, genre);
  }
  return result;
}

function startSync() {
  let stopped = false;
  let scanTimer: number | undefined;
  const active = () => !stopped;
  const database = openCache().catch((error: unknown) => {
    console.warn('无法打开曲风缓存', error);
    return null;
  });
  styles = createGenreCatalog(
    database,
    (track) => {
      const song = cached(songKey(track));
      const genre =
        track.provider === 'qq' && track.album_id && !song ? cached(albumKey(track)) : song;
      if (genre === undefined) add(track);
      return genre;
    },
    () => {
      revision++;
    },
  );
  function worker(provider: 'qq' | 'netease') {
    const highQueue = new Map<string, Job>();
    const queue = new Map<string, Job>();
    let failures = 0;
    let timer: number | undefined;
    let lastStart = 0;
    let requests = 0;
    let batchResume = 0;
    function schedule() {
      if (stopped || (!highQueue.size && !queue.size) || timer !== undefined) return;
      const now = Date.now();
      const retry = failures ? Math.min(300000, 1000 * 2 ** Math.min(9, failures)) : 0;
      const delay = Math.max(
        retry,
        batchResume - now,
        lastStart + genreInterval(provider) - now,
        resumeTime(provider) - now,
      );
      timer = window.setTimeout(() => void step(), delay);
    }
    function add(track: Job, priority = false) {
      if (stopped || !needsLookup(track)) return;
      const key = songKey(track);
      const job = { provider, id: track.id, album_id: track.album_id };
      if (priority) {
        queue.delete(key);
        highQueue.set(key, job);
      } else if (!highQueue.has(key)) {
        queue.set(key, job);
      }
      schedule();
    }
    async function step() {
      const db = await database;
      if (stopped) return;
      let track: Job | undefined;
      let priority = false;
      // Reserve every fifth request for the library while discovery is busy.
      for (const q of requests % 5 === 4 ? [queue, highQueue] : [highQueue, queue]) {
        for (const [key, job] of q) {
          q.delete(key);
          if (needsLookup(job)) {
            priority = q === highQueue;
            track = job;
            break;
          }
        }
        if (track) break;
      }
      if (!track) {
        timer = undefined;
        schedule();
        return;
      }
      try {
        const album = cached(songKey(track)) === '';
        const key = album ? albumKey(track) : songKey(track);
        const job = track;
        const values = await personalRequest(
          provider,
          active,
          () => {
            lastStart = Date.now();
            if (++requests % 20 === 0) batchResume = lastStart + 30000;
            return window.cerise.online.catalog(
              album ? 'personalAlbumGenres' : 'personalSongGenres',
              job.provider,
              album ? job.album_id : job.id,
              1,
            );
          },
          'background',
        );
        if (stopped) return;
        const genre = values[0] ?? '';
        const label = { genre, expires: Date.now() + (genre ? 180 : 14) * day };
        labels.set(key, label);
        failures = 0;
        if (genre) revision++;
        styles?.invalidate();
        if (!album) add(track, priority);
        if (db) {
          const tx = db.transaction('labels', 'readwrite');
          tx.objectStore('labels').put({ id: key, ...label });
          tx.onabort = () => console.warn('无法保存曲风缓存', tx.error);
        }
      } catch (error) {
        if (!stopped) {
          if (error !== paused) console.warn('后台曲风查询失败', track.provider, error);
          if (Date.now() >= resumeTime(provider)) failures++;
          add(track, priority);
        }
      } finally {
        timer = undefined;
        schedule();
      }
    }
    return {
      add,
      stop() {
        window.clearTimeout(timer);
        highQueue.clear();
        queue.clear();
      },
    };
  }
  const workers = { qq: worker('qq'), netease: worker('netease') };
  function add(track: Job, priority = false) {
    if (track.provider !== 'kugou') workers[track.provider].add(track, priority);
  }
  enqueue = add;
  async function scan() {
    let failed = false;
    try {
      await database;
      if (stopped) return;
      await Promise.all(
        (await onlineMusicService.accounts()).map(async (account) => {
          if (stopped) return;
          if (!account.connected || account.expired || account.provider === 'kugou') return;
          const reader = personalReader(
            account,
            active,
            () => {
              failed = true;
            },
            true,
          );
          const directory = await reader.owned();
          for (const list of directory.lists) {
            if (!directory.current()) return;
            const tracks = await directory.tracks(list);
            if (!directory.current()) return;
            for (const track of tracks) if (track.id) add(track);
          }
        }),
      );
    } catch (error) {
      failed = true;
      console.warn('后台歌单读取失败', error);
    }
    if (!stopped) scanTimer = window.setTimeout(() => void scan(), failed ? 60000 : 3600000);
  }
  scanTimer = window.setTimeout(() => void scan(), 3000);
  return () => {
    stopped = true;
    enqueue = undefined;
    styles?.stop();
    styles = undefined;
    window.clearTimeout(scanTimer);
    workers.qq.stop();
    workers.netease.stop();
    void database.then((db) => db?.close());
  };
}

// React Activity suspends the home page on navigation. This job belongs to the app.
export function usePersonalGenreSync() {
  const enabled = useOnlineMusicSettings((s) => s.enabled && isPersonalizedActive(s));
  useEffect(() => {
    if (!enabled) return;
    let stop = startSync();
    const reset = () => {
      stop();
      stop = startSync();
    };
    const listener = listenDesktopEvent('online-music:account-changed', reset);
    window.addEventListener('cerise:history-changed', reset);
    return () => {
      stop();
      window.removeEventListener('cerise:history-changed', reset);
      void listener.then((unlisten) => unlisten()).catch(console.error);
    };
  }, [enabled]);
}
