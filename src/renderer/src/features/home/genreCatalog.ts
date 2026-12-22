import { planMixRecall } from '@/features/home/personalMixRecall';
import { cachedSimilarTracks, similarTracks } from '@/features/home/personalMetadata';
import { matchingRecording } from '@/features/home/genreMatch';
import { artistKey, normalize, type Profile } from '@/features/home/personalRecommendations';
import {
  genreInterval,
  paused,
  personalRequest,
  resumeTime,
} from '@/features/home/personalRequests';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import type { MusicProvider, OnlineArtist, OnlineTrack } from '@shared/music-catalog';
import type { SongMetadata } from '@/types';

export interface GenreInput {
  profile: Profile;
  extra: SongMetadata[];
  saved: Set<string>;
  providers: MusicProvider[];
  seeds: string[];
  sources: {
    provider: MusicProvider;
    links: Map<string, { id: string; cover?: string }>;
    similarById: Map<string, OnlineArtist[]>;
  }[];
}
const hour = 3600000;
type Entry = { id: string; expires: number; value: unknown };
type Task = { provider: MusicProvider; ttl: number; fetch: () => Promise<unknown> };

// This queue owns only public metadata. Listening data and ranking stay in memory.
export function createGenreCatalog(
  database: Promise<IDBDatabase | null>,
  label: (track: Pick<OnlineTrack, 'id' | 'provider' | 'album_id'>) => string | undefined,
  changed: () => void,
) {
  const cache = new Map<string, Entry>();
  const tasks = new Map<string, Task>();
  const urgent = new Map<string, Task>();
  const running = new Set<string>();
  const workers = new Map<
    MusicProvider,
    { timer?: number; notBefore: number; requests: number; failures: number }
  >();
  let recordingRevision = 0;
  let input: GenreInput | undefined;
  let output: SongMetadata[] = [];
  let stationData:
    | { covers: Map<string, string>; related: [string, string][]; songs: SongMetadata[] }
    | undefined;
  let pendingMixes: { communities: string[][]; blocked: SongMetadata[]; round: number } | undefined;
  let recall: ReturnType<typeof planMixRecall> | undefined;
  let mixes: ReturnType<NonNullable<typeof recall>> | undefined;
  let stopped = false;
  let retry: number | undefined;
  let rebuild: number | undefined;
  let idle: number | undefined;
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
    // A paused source must not occupy the entire background queue.
    if (
      !key.startsWith('recording/') &&
      urgent.size >= 20 &&
      [...urgent.values()].filter((task) => task.provider === provider).length >= 20
    )
      return undefined;
    const queue = key.startsWith('recording/') ? tasks : urgent;
    if (!running.has(id) && !tasks.has(id) && !urgent.has(id))
      queue.set(id, { provider, ttl, fetch });
    return undefined;
  }
  function nextTask(provider: MusicProvider) {
    for (const queue of [urgent, tasks])
      for (const entry of queue) if (entry[1].provider === provider) return entry;
    return undefined;
  }
  function schedule(delay: number) {
    if (stopped) return;
    for (const provider of input?.providers ?? []) {
      let worker = workers.get(provider);
      if (!worker) {
        worker = { notBefore: 0, requests: 0, failures: 0 };
        workers.set(provider, worker);
      }
      if (worker.timer !== undefined) continue;
      if (!nextTask(provider)) continue;
      worker.timer = window.setTimeout(
        () => void step(provider),
        Math.max(delay, Math.max(worker.notBefore, resumeTime(provider)) - Date.now()),
      );
    }
  }
  async function step(provider: MusicProvider) {
    const worker = workers.get(provider)!;
    const next = nextTask(provider);
    if (!next || resumeTime(provider) > Date.now()) {
      delete worker.timer;
      schedule(0);
      return;
    }
    const [id, { ttl, fetch }] = next;
    urgent.delete(id);
    tasks.delete(id);
    running.add(id);
    try {
      // similarTracks already uses the shared platform lane and playback cache.
      const isMix = id.startsWith(provider + '/mix/');
      const value = isMix
        ? await fetch()
        : await personalRequest(provider, () => !stopped, fetch, 'background');
      const db = await database;
      if (stopped) return;
      worker.failures = 0;
      if (!isMix) {
        const empty = value === null || value === '' || (Array.isArray(value) && !value.length);
        const entry = { id, value, expires: Date.now() + (empty ? Math.min(ttl, 24 * hour) : ttl) };
        cache.set(id, entry);
        if (db) {
          const tx = db.transaction('styles', 'readwrite');
          tx.objectStore('styles').put(entry);
          tx.onabort = () => console.warn('曲风匹配缓存写入失败', tx.error);
        }
        if (value && id.includes('/recording/')) recordingRevision++;
      }
      invalidate();
    } catch (error) {
      if (stopped) return;
      invalidate();
      if (error !== paused) console.warn('曲风匹配请求失败', provider, error);
      if (resumeTime(provider) > Date.now()) urgent.set(id, next[1]);
      else {
        worker.failures++;
        cache.set(id, { id, value: undefined, expires: Date.now() + 300000 });
        if (retry === undefined)
          retry = window.setTimeout(() => {
            retry = undefined;
            invalidate(0);
          }, 300000);
      }
    } finally {
      running.delete(id);
      delete worker.timer;
      worker.notBefore =
        Date.now() +
        Math.max(
          genreInterval(provider),
          ++worker.requests % 20 === 0 ? 30000 : 0,
          worker.failures ? Math.min(300000, 5000 * 2 ** Math.min(worker.failures, 6)) : 0,
        );
      schedule(0);
    }
  }

  function findRecording(provider: MusicProvider, t: OnlineTrack) {
    return lookup(
      provider,
      'recording/' + t.provider + '/' + t.id,
      30 * 24 * hour,
      async () =>
        matchingRecording(
          t,
          (await onlineMusicService.search(provider, t.title + ' ' + t.artist, 1)).items,
        ) ?? null,
    );
  }

  function collect({ profile, extra, saved, providers }: GenreInput) {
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
      } else if (t.id && (t.provider === 'kugou' || label(t) === '')) {
        const key = t.provider + '/' + t.album_id;
        if (!missing.has(key)) missing.set(key, song);
      }
    }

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
        if (!providers.includes(provider)) continue;
        const match = findRecording(provider, t);
        if (match === undefined) break;
        if (!match) continue;
        const genre = cache.get(provider + '/genre/' + match.id);
        const value =
          genre && genre.expires > Date.now() && typeof genre.value === 'string' && genre.value
            ? genre.value
            : label(match);
        if (value === undefined) break;
        if (!value) continue;
        const song = { ...source, genre: value };
        direct.set(song.path!, value);
        if (!saved.has(song.path!)) candidates.push(song);
        break;
      }
    }
    return candidates;
  }

  function collectMixes() {
    if (pendingMixes && input) {
      const { communities, blocked, round } = pendingMixes;
      pendingMixes = undefined;
      recall = planMixRecall(
        communities,
        input.providers,
        input.profile.songs,
        input.extra,
        blocked,
        round,
      );
    }
    if (!recall) return;
    const next = recall(
      (t) =>
        cachedSimilarTracks(t.provider, t.id) ??
        lookup(t.provider, 'mix/' + t.id, 0, () =>
          similarTracks(t.provider, t.id, () => !stopped, 'background'),
        ),
    );
    if (
      next.songs.length !== (mixes?.songs.length ?? 0) ||
      next.signals.some(
        (s, i) =>
          s.path !== mixes?.signals[i]?.path || s.seedTrack !== mixes?.signals[i]?.seedTrack,
      )
    ) {
      mixes = next;
      changed();
    }
  }

  function collectStations({ seeds, sources, profile, extra, providers }: GenreInput) {
    const available = new Set(
      [...profile.songs, ...extra].filter((s) => !s.online || s.online.id).map(artistKey),
    );
    const covers = new Map<string, string>();
    const related: [string, string][] = [];
    const songs: SongMetadata[] = [];
    const ordered = providers.map((p) => sources.find((source) => source.provider === p)!);
    for (const seed of seeds) {
      const guests = new Set<string>();
      for (const { provider, links, similarById } of ordered) {
        const artist =
          links.get(seed) ??
          lookup(
            provider,
            'artist-id/' + seed,
            30 * 24 * hour,
            async () =>
              (await onlineMusicService.searchArtists(provider, seed, 1)).items.find(
                (a) => a.id && normalize(a.name) === seed,
              ) ?? null,
          );
        if (artist === undefined) break;
        if (!artist?.id) continue;
        const portrait = (id: string) =>
          lookup(provider, 'portrait/' + id, 30 * 24 * hour, () =>
            window.cerise.online.catalog('personalArtistCover', provider, id, 1),
          );
        const cover = covers.get(seed) || artist.cover || portrait(artist.id);
        if (cover) covers.set(seed, cover);
        const similar =
          similarById.get(artist.id) ??
          lookup(provider, 'similar/' + artist.id, 7 * 24 * hour, () =>
            onlineMusicService.similarArtists(provider, artist.id),
          );
        if (!similar) break;
        let waiting = false;
        for (const guest of similar) {
          const name = normalize(guest.name);
          if (!name || name === seed || !guest.id || guests.has(name)) continue;
          const image = guest.cover || portrait(guest.id);
          if (image === undefined) {
            waiting = true;
            break;
          }
          if (!image || image === cover || [...guests].some((key) => covers.get(key) === image))
            continue;
          if (!available.has(name)) {
            const tracks = lookup(provider, 'guest-songs/' + guest.id, 7 * 24 * hour, async () =>
              (await onlineMusicService.artistSongs(provider, guest.id)).items
                .filter((t) => t.id && normalize(t.artists?.[0]?.name || t.artist) === name)
                .slice(0, 15),
            );
            if (!tracks) {
              waiting = true;
              break;
            }
            if (!tracks.length) continue;
            songs.push(...tracks.map(onlineTrackMetadata));
            available.add(name);
          }
          covers.set(name, image);
          guests.add(name);
          related.push([seed, name]);
          if (guests.size >= 2) break;
        }
        if (waiting || (cover && guests.size >= 2)) break;
      }
    }
    if (
      covers.size !== (stationData?.covers.size ?? 0) ||
      related.length !== (stationData?.related.length ?? 0) ||
      songs.length !== (stationData?.songs.length ?? 0) ||
      [...covers].some(([k, v]) => stationData?.covers.get(k) !== v) ||
      related.some(
        ([a, b], i) => stationData?.related[i]?.[0] !== a || stationData?.related[i]?.[1] !== b,
      ) ||
      songs.some((s, i) => stationData?.songs[i]?.path !== s.path)
    ) {
      stationData = { covers, related, songs };
      changed();
    }
  }

  function invalidate(delay = 3000) {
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
              collectMixes();
              collectStations(input);
              if (
                next.length !== output.length ||
                next.some((s, i) => s.path !== output[i]?.path || s.genre !== output[i]?.genre)
              ) {
                output = next;
                changed();
              }
              schedule(0);
            },
            { timeout: 3000 },
          );
        }),
      delay,
    );
  }
  return {
    get recordingRevision() {
      return recordingRevision;
    },
    // Resolve only selected recordings. Share the metadata queue and its negative cache.
    preferredCopies(provider: MusicProvider, songs: SongMetadata[], enqueue: boolean) {
      const matches = new Map<string, OnlineTrack>();
      let budget = enqueue ? 12 : 0;
      for (const song of songs) {
        const t = song.online;
        if (!song.path || !t?.id || t.provider === provider || !t.album || !t.duration) continue;
        const key = provider + '/recording/' + t.provider + '/' + t.id;
        const cached = cache.get(key);
        if (cached && cached.expires > Date.now()) {
          if (cached.value) matches.set(song.path, cached.value as OnlineTrack);
          continue;
        }
        if (!budget || urgent.has(key) || running.has(key)) continue;
        budget--;
        findRecording(provider, t);
        const queued = tasks.get(key);
        if (queued) {
          tasks.delete(key);
          urgent.set(key, queued);
        }
      }
      if (enqueue) schedule(0);
      return matches;
    },
    startMixes(communities: string[][], blocked: SongMetadata[], round: number) {
      if (!input || stopped) return;
      pendingMixes = { communities, blocked, round };
      invalidate(0);
    },
    get mixes() {
      return mixes;
    },
    get stations() {
      return stationData;
    },
    get albums() {
      return output;
    },
    async read(next: GenreInput) {
      await ready;
      if (stopped) return [];
      if (input) {
        tasks.clear();
        urgent.clear();
      }
      input = next;
      stationData = undefined;
      pendingMixes = undefined;
      recall = undefined;
      mixes = undefined;
      invalidate(0);
      // Read restored metadata before ranking. Network work stays on the throttled queue.
      output = collect(next);
      schedule(0);
      return output;
    },
    invalidate,
    stop() {
      stopped = true;
      for (const worker of workers.values()) window.clearTimeout(worker.timer);
      window.clearTimeout(retry);
      window.clearTimeout(rebuild);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      tasks.clear();
      urgent.clear();
    },
  };
}
