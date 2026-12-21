import { albumRepresentative, preferredStyles } from '@/features/home/personalCatalog';
import { matchingAlbum, matchingRecording } from '@/features/home/genreMatch';
import { normalize, normalizeGenre, type Profile } from '@/features/home/personalRecommendations';
import {
  genreInterval,
  paused,
  personalRequest,
  resumeTime,
} from '@/features/home/personalRequests';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import type { MusicProvider, OnlineTrack } from '@shared/music-catalog';
import type { SongMetadata } from '@/types';

export interface GenreInput {
  profile: Profile;
  extra: SongMetadata[];
  saved: Set<string>;
  providers: MusicProvider[];
}
const hour = 3600000;
type Entry = { id: string; expires: number; value: unknown };
type Task = { provider: MusicProvider; ttl: number; fetch: () => Promise<unknown> };

// This queue owns only public metadata. Listening data and ranking stay in memory.
export function createGenreCatalog(
  database: Promise<IDBDatabase | null>,
  label: (track: OnlineTrack) => string | undefined,
  changed: () => void,
) {
  const cache = new Map<string, Entry>();
  const tasks = new Map<string, Task>();
  const urgent = new Map<string, Task>();
  let running = '';
  let notBefore = 0;
  let input: GenreInput | undefined;
  let output: SongMetadata[] = [];
  let stopped = false;
  let timer: number | undefined;
  let rebuild: number | undefined;
  let idle: number | undefined;
  let requests = 0;
  let failures = 0;
  const ready = database.then(async (db) => {
    if (!db || stopped) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction('styles', 'readwrite');
      const cursor = tx.objectStore('styles').openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        const entry = row.value as Entry;
        if (entry.expires > Date.now()) cache.set(entry.id, entry);
        else row.delete();
        row.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => {
        console.warn('曲风匹配缓存读取失败', tx.error);
        resolve();
      };
    });
  });

  function lookup<T>(provider: MusicProvider, key: string, ttl: number, fetch: () => Promise<T>) {
    const id = provider + '/' + key;
    const entry = cache.get(id);
    if (entry && entry.expires > Date.now()) return entry.value as T;
    const queue = key.startsWith('recording/') || key.startsWith('album/') ? tasks : urgent;
    if (running !== id && !tasks.has(id) && !urgent.has(id))
      queue.set(id, { provider, ttl, fetch });
    return undefined;
  }
  function schedule(delay: number) {
    if (!stopped && (tasks.size || urgent.size) && timer === undefined)
      timer = window.setTimeout(() => void step(), Math.max(delay, notBefore - Date.now()));
  }
  async function step() {
    let next: [string, Task] | undefined;
    for (const queue of [urgent, tasks]) {
      for (const entry of queue) {
        if (resumeTime(entry[1].provider) > Date.now()) continue;
        next = entry;
        queue.delete(entry[0]);
        break;
      }
      if (next) break;
    }
    if (!next) {
      timer = undefined;
      schedule(30000);
      return;
    }
    const [id, task] = next;
    running = id;
    const { provider, ttl, fetch } = task;
    try {
      const value = await personalRequest(provider, () => !stopped, fetch);
      const db = await database;
      if (stopped) return;
      const empty = value === null || value === '' || (Array.isArray(value) && !value.length);
      const entry = { id, value, expires: Date.now() + (empty ? Math.min(ttl, 24 * hour) : ttl) };
      cache.set(id, entry);
      failures = 0;
      if (db) {
        const tx = db.transaction('styles', 'readwrite');
        tx.objectStore('styles').put(entry);
        tx.onabort = () => console.warn('曲风匹配缓存写入失败', tx.error);
      }
      invalidate();
    } catch (error) {
      if (stopped) return;
      if (error !== paused) console.warn('曲风匹配请求失败', provider, error);
      if (resumeTime(provider) > Date.now()) urgent.set(id, task);
      else {
        failures++;
        cache.set(id, { id, value: undefined, expires: Date.now() + 300000 });
      }
    } finally {
      running = '';
      timer = undefined;
      notBefore =
        Date.now() +
        Math.max(
          genreInterval(provider),
          ++requests % 20 === 0 ? 30000 : 3000,
          failures ? Math.min(300000, 5000 * 2 ** Math.min(failures, 6)) : 0,
        );
      schedule(0);
    }
  }

  function collect({ profile, extra, saved, providers }: GenreInput) {
    const preferred = providers[0];
    const direct = new Map<string, string>();
    const candidates: SongMetadata[] = [];
    const missing = new Map<string, SongMetadata>();
    const recordings = new Map<string, OnlineTrack[]>();
    for (const song of [...profile.songs, ...extra]) {
      const t = song.online;
      if (!t?.album_id || !song.path) continue;
      const genre = song.genre || (t.id ? label(t) : undefined);
      if (genre) {
        direct.set(song.path, genre);
        if (t.id) {
          const key = normalize(t.title);
          const copies = recordings.get(key) ?? [];
          copies.push(t);
          recordings.set(key, copies);
        }
        if (t.provider !== preferred && !saved.has(song.path)) candidates.push({ ...song, genre });
      } else if (t.id && (t.provider === 'kugou' || label(t) === '')) {
        const key = t.provider + '/' + t.album_id;
        if (!missing.has(key)) missing.set(key, song);
      }
    }
    const results: SongMetadata[] = [];
    for (const source of missing.values()) {
      const t = source.online!;
      if (!t.title || !t.artist || !t.duration || !t.album) continue;
      const known = matchingRecording(t, recordings.get(normalize(t.title)) ?? []);
      const knownGenre = known && direct.get(`online://${known.provider}/${known.id}`);
      if (knownGenre) {
        direct.set(source.path!, knownGenre);
        if (!saved.has(source.path!)) candidates.push({ ...source, genre: knownGenre });
        continue;
      }
      const sources: MusicProvider[] =
        t.provider === 'qq' ? ['netease'] : t.provider === 'netease' ? ['qq'] : ['qq', 'netease'];
      for (const provider of sources) {
        const match = lookup(
          provider,
          'recording/' + t.provider + '/' + t.id,
          30 * 24 * hour,
          async () =>
            matchingRecording(
              t,
              (await onlineMusicService.search(provider, t.title + ' ' + t.artist, 1)).items,
            ) ?? null,
        );
        if (match === undefined) break;
        if (!match) continue;
        const genre =
          label(match) ??
          lookup(
            provider,
            'genre/' + match.id,
            90 * 24 * hour,
            async () =>
              (
                await window.cerise.online.catalog('personalSongGenres', provider, match.id, 1)
              )[0] ?? '',
          );
        if (genre === undefined) break;
        if (!genre) continue;
        const song = { ...source, genre };
        direct.set(song.path!, genre);
        if (!saved.has(song.path!)) candidates.push(song);
        break;
      }
    }
    const styles = preferredStyles(profile, extra, saved, direct);
    const neteaseAvailable = providers.includes('netease') && resumeTime('netease') <= Date.now();
    const qqAvailable = providers.includes('qq') && resumeTime('qq') <= Date.now();
    const tags =
      styles.length && neteaseAvailable
        ? lookup('netease', 'tags', 7 * 24 * hour, () =>
            window.cerise.online.catalog('personalStyleTags', 'netease', 'all', 1),
          )
        : undefined;
    const releases: SongMetadata[] = [];
    const used = new Set<string>();
    for (const [styleIndex, name] of styles.entries()) {
      if (used.size === 3) break;
      // Spread genre album lookups across QQ and NetEase so NetEase 405 never wipes out genre shelves.
      const preferQq = qqAvailable && (!neteaseAvailable || styleIndex === 1);
      if (preferQq) {
        used.add('qq:' + name);
        const albums = lookup('qq', 'style-albums/' + name, 6 * hour, async () =>
          (await onlineMusicService.searchAlbums('qq', name, 1)).items.slice(0, 12),
        );
        for (const album of albums ?? []) {
          if (!album.artists.length) continue;
          const matched = !album.genre || normalizeGenre(album.genre) === name;
          if (matched)
            releases.push(albumRepresentative('qq', { ...album, genre: name }, album.artists[0]));
        }
        continue;
      }
      if (!tags) continue;
      const tag =
        tags.find(
          (t) => normalize(t.name) === normalize(name) || normalize(t.english) === normalize(name),
        ) ??
        tags.find((t) => normalizeGenre(t.name) === name || normalizeGenre(t.english) === name);
      if (!tag || used.has(tag.id)) continue;
      used.add(tag.id);
      const albums = lookup('netease', 'style/' + tag.id, 6 * hour, () =>
        window.cerise.online.catalog('personalStyleAlbums', 'netease', tag.id, 1),
      );
      for (const album of albums ?? [])
        releases.push(albumRepresentative('netease', { ...album, genre: name }, album.artists[0]));
    }
    const seen = new Set<string>();
    for (const song of [...releases, ...candidates]) {
      const t = song.online!;
      const key = t.provider + '/' + t.album_id;
      if (seen.has(key)) continue;
      seen.add(key);
      if (t.provider !== preferred && song.album && song.artist) {
        const match = lookup(
          preferred,
          'album/' + key,
          30 * 24 * hour,
          async () =>
            matchingAlbum(
              song,
              (
                await onlineMusicService.searchAlbums(
                  preferred,
                  song.album + ' ' + (t.artists?.[0]?.name || song.artist),
                  1,
                )
              ).items,
            ) ?? null,
        );
        if (match) {
          const mapped = albumRepresentative(
            preferred,
            { ...match, genre: song.genre || '' },
            match.artists[0],
          );
          results.push({ ...mapped, year: mapped.year || song.year });
          continue;
        }
      }
      if (providers.includes(t.provider)) results.push(song);
    }
    return results;
  }

  function invalidate(delay = 10000) {
    if (stopped || !input || rebuild !== undefined) return;
    rebuild = window.setTimeout(
      () =>
        void ready.then(() => {
          if (stopped) return;
          idle = window.requestIdleCallback(
            () => {
              rebuild = undefined;
              if (stopped || !input) return;
              const next = collect(input);
              if (
                next.length !== output.length ||
                next.some((s, i) => s.path !== output[i]?.path || s.genre !== output[i]?.genre)
              ) {
                output = next;
                changed();
              }
              schedule(3000);
            },
            { timeout: 3000 },
          );
        }),
      delay,
    );
  }
  return {
    get albums() {
      return output;
    },
    async read(next: GenreInput) {
      await ready;
      if (stopped) return [];
      if (input && input.providers.join() !== next.providers.join()) {
        tasks.clear();
        urgent.clear();
      }
      input = next;
      // Read restored metadata before ranking. Network work stays on the throttled queue.
      output = collect(next);
      schedule(3000);
      return output;
    },
    invalidate,
    stop() {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(rebuild);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      tasks.clear();
      urgent.clear();
    },
  };
}
