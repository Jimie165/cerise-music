import i18n from '@/i18n/index';
import { onlineTrackMetadata } from '@/features/online-music/onlineMusicService';
import { albumIdentity } from '@/features/home/genreMatch';
import {
  startMixRecall,
  mixMetadata,
  cachedGenreAlbums,
  preferredCopies,
  recordingRevision,
  cachedGenreHints,
  stationMetadata,
  candidateGenreRevision,
  personalGenres,
} from '@/features/home/personalGenres';
import { restoreHome, storeHome } from '@/features/home/personalSnapshot';
import {
  catalogGeneration,
  clearPersonalCatalog,
  readPersistentCache,
} from '@/features/home/personalCatalogCache';
import { paused } from '@/features/home/personalRequests';
import { recommendationEntry } from '@/features/online-music/onlineRecommendationCache';
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHomeAccounts } from '@/features/home/useHomeAccounts';
import {
  isPersonalizedActive,
  useOnlineMusicSettings,
} from '@/features/online-music/useOnlineMusicSettings';
import { useNavigationStore } from '@/store/useNavigationStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { invokeLocal } from '@/services/localService';
import { historyService } from '@/services/historyService';
import {
  personalCatalog,
  personalMoodRecall,
  preferredStyles,
  type Release,
} from '@/features/home/personalCatalog';
import {
  type recommend,
  artistKey,
  discoveryKeys,
  normalize,
  type MoodPools,
  type Profile,
  type Selection,
} from '@/features/home/personalRecommendations';
import {
  loadRankingWeights,
  saveRankingWeights,
  updateRankingWeights,
  type FeatureVector,
} from '@/features/home/personalRankingModel';
import type { RankingRequest } from '@/features/home/personalRanking.worker';
import type { OnlineAccount, MusicProvider } from '@shared/music-catalog';

export interface PortraitSource {
  provider: MusicProvider;
  id: string;
  cover?: string;
}

export interface Feed {
  artistSources?: Record<string, PortraitSource>;
  picks: ReturnType<typeof recommend>;
  releases: Release[];
  cutoff: number;
  seeds: string[];
}

function withArtistStations(picks: Feed['picks'], artistStations: Selection[]) {
  const stations = picks.stations.filter((item) => item.recommendation.kind !== 'artistRadio');
  return { ...picks, stations: [...stations, ...artistStations], artistStations };
}

// Drop a newly played album without regenerating the other shelves or reloading the catalogue.
function excludePlayingAlbum(feed: Feed) {
  const { metadata, isPlaying } = usePlayerStore.getState();
  if (!isPlaying || !metadata) return feed;
  const keys = new Set(discoveryKeys(metadata));
  let changed = false;
  const shelves = feed.picks.shelves.map((row) => {
    if (row.category !== 'similar') return row;
    const songs = row.songs.filter((song) => !discoveryKeys(song).some((key) => keys.has(key)));
    if (songs.length === row.songs.length) return row;
    changed = true;
    return { ...row, songs };
  });
  return changed
    ? { ...feed, picks: { ...feed.picks, shelves: shelves.filter((s) => s.songs.length) } }
    : feed;
}

const homeCache = () =>
  recommendationEntry<{ key: string; scope: string; feed: Feed; genreRevision: number }>(
    'personal/home',
  );
function applyPreferredCopies(
  picks: Feed['picks'],
  provider: MusicProvider,
  enqueue = false,
): Feed['picks'] {
  const lists = new Set<Selection>([
    ...picks.dailyMixes,
    picks.personalMix,
    ...picks.mixes,
    ...picks.stations,
    ...picks.memories,
  ]);
  const matches = preferredCopies(
    provider,
    Array.from(lists).flatMap((list) => list.songs),
    enqueue,
  );
  if (!matches?.size) return picks;

  // Several shelves share selections. Keep those references aligned without changing the visible feed.
  const replacements = new Map<Selection, Selection>();
  for (const list of lists) {
    if (!list.songs.some((song) => song.path && matches.has(song.path))) continue;
    const meta = list.meta && { ...list.meta };
    const songs = list.songs.map((song) => {
      const match = song.path && matches.get(song.path);
      if (!match) return song;
      const copy = onlineTrackMetadata(match);
      if (meta && song.path && copy.path && meta[song.path]) meta[copy.path] = meta[song.path];
      return copy;
    });
    replacements.set(list, { ...list, songs, meta });
  }
  const replace = (list: Selection) => replacements.get(list) ?? list;
  return {
    ...picks,
    dailyMixes: picks.dailyMixes.map(replace),
    personalMix: replace(picks.personalMix),
    mixes: picks.mixes.map(replace),
    moods: picks.moods.map(replace),
    stations: picks.stations.map(replace),
    artistStations: picks.artistStations.map(replace),
    memories: picks.memories.map(replace),
  };
}
type CatalogResult = Awaited<ReturnType<typeof personalCatalog>>;
function collectArtistCovers(results: CatalogResult[]) {
  const covers = new Map<string, string>(stationMetadata()?.covers ?? []);
  for (const { links } of results)
    for (const [key, link] of links)
      if (link.cover && !covers.has(key)) covers.set(key, link.cover);
  return covers;
}

async function loadPortrait(
  lead: NonNullable<Selection['lead']>,
  results: CatalogResult[],
  active: () => boolean,
) {
  const source =
    results.find((r) => r.provider === lead.provider && lead.id) ??
    results.find((r) => r.links.get(lead.key)?.id) ??
    results[0];
  const { provider, links } = source;
  const id = (provider === lead.provider && lead.id) || links.get(lead.key)?.id;
  const key = 'personal/portrait/' + provider + '/' + (id || 'name/' + lead.key);
  const [cover] = await readPersistentCache(
    key,
    30 * 86400000,
    async (request) => {
      let artistId = id;
      if (!artistId) {
        const page = await request(() =>
          window.cerise.online.catalog('searchArtists', provider, lead.name, 1),
        );
        const match = page.items.find((a) => normalize(a.name) === lead.key);
        if (!match) return [];
        if (provider !== 'qq' && match.cover) return [match.cover];
        artistId = match.id;
      }
      if (!artistId) return [];
      const url = await request(() =>
        window.cerise.online.catalog('personalArtistCover', provider, artistId, 1),
      );
      return url ? [url] : [];
    },
    { provider, active, priority: 'background' },
  );
  return cover;
}
export function clearPersonalHome() {
  homeCache().items = undefined;
  clearPersonalCatalog();
  void storeHome();
}
export const PersonalHomeContext = createContext<ReturnType<typeof usePersonalHome>>(undefined);
const offlineAccounts: OnlineAccount[] = [];
/** Keeps the refresh that follows leaving the home page out of the page transition. */
const LEAVE_REFRESH_DELAY = 1000;
export function usePersonalHome() {
  const enabled = useOnlineMusicSettings(isPersonalizedActive);
  const online = useOnlineMusicSettings((s) => s.enabled);
  const { accounts: loaded } = useHomeAccounts(enabled && online);
  const accounts = online ? (loaded ?? offlineAccounts) : offlineAccounts;
  const ready = enabled && (!online || !!loaded);
  const manual = useRef(false);
  const pending = useRef<(() => void) | undefined>(undefined);
  const genreRequest = useRef<
    { provider: MusicProvider; current: () => boolean; build: () => RankingRequest } | undefined
  >(undefined);
  const visible = useNavigationStore((s) => s.currentPage === 'home');
  const library = useLibraryStore((s) => s.libraryVersion);
  const playlists = useLibraryStore((s) => s.playlistVersion);
  const favorites = useLibraryStore((s) => s.favoritesVersion);
  const favoriteArtists = useLibraryStore((s) => s.favoriteArtists);
  const disliked = useLibraryStore((s) => s.dislikedPaths);
  const [revision, setRevision] = useState(0);
  const identities = accounts
    .filter((a) => a.connected && !a.expired)
    .map((a) => a.provider + ':' + a.user_id)
    .sort();
  const accountKey = JSON.stringify(identities);
  const preferred = useOnlineMusicSettings((s) => s.provider);
  const scope = JSON.stringify([
    'unified-catalog-v6',
    preferred,
    online,
    accountKey,
    [...disliked].sort(),
  ]);
  const key = JSON.stringify([
    scope,
    library,
    playlists,
    favorites,
    [...favoriteArtists.keys()].sort(),
  ]);
  const cache = homeCache();
  const cached = cache.items?.[0];
  const [feed, setFeed] = useState<Feed | undefined>(() =>
    cached?.scope === scope ? cached.feed : undefined,
  );
  const featureLookup = useRef<Map<string, FeatureVector>>(new Map());
  useEffect(() => {
    const map = new Map<string, FeatureVector>();
    if (feed) {
      const lists = [
        feed.picks.personalMix,
        ...feed.picks.stations,
        ...(feed.picks.dailyMixes ?? []),
        ...feed.picks.mixes,
        ...feed.picks.moods,
      ];
      for (const list of lists) {
        if (!list.meta) continue;
        for (const [path, info] of Object.entries(list.meta)) map.set(path, info.features);
      }
    }
    featureLookup.current = map;
  }, [feed]);
  useEffect(() => {
    let trackedPath = '';
    let maxTime = 0;
    let trackedDuration = 0;
    const flushFeedback = () => {
      if (!trackedPath) return;
      const features = featureLookup.current.get(trackedPath);
      if (features && maxTime >= 2) {
        const ratio = trackedDuration > 0 ? maxTime / trackedDuration : 0;
        if (ratio >= 0.6 || maxTime >= 90) {
          saveRankingWeights(updateRankingWeights(loadRankingWeights(), features, 1));
        } else if (maxTime < 20 && (trackedDuration <= 0 || ratio < 0.25)) {
          saveRankingWeights(updateRankingWeights(loadRankingWeights(), features, 0));
        }
      }
      trackedPath = '';
      maxTime = 0;
      trackedDuration = 0;
    };
    return usePlayerStore.subscribe((player, previous) => {
      const prevPath = previous.metadata?.path ?? '';
      const nextPath = player.metadata?.path ?? '';
      if (nextPath !== prevPath) {
        flushFeedback();
        if (nextPath && featureLookup.current.has(nextPath)) {
          trackedPath = nextPath;
          trackedDuration = player.metadata?.duration ?? 0;
          maxTime = player.currentTime;
        }
      } else if (trackedPath && player.currentTime > maxTime) {
        maxTime = player.currentTime;
      }
      if (!player.isPlaying || (previous.isPlaying && previous.metadata === player.metadata))
        return;
      // The cached feed may already belong to the next visit.
      setFeed((shown) => shown && excludePlayingAlbum(shown));
    });
  }, []);
  const [loading, setLoading] = useState(!feed);
  const [error, setError] = useState('');
  useEffect(() => {
    const clear = () => {
      cache.items = undefined;
      genreRequest.current = undefined;
      setFeed(undefined);
      setRevision((r) => r + 1);
    };
    window.addEventListener('cerise:history-changed', clear);
    return () => window.removeEventListener('cerise:history-changed', clear);
  }, [cache]);
  // Batch metadata changes without re-fetching any catalogues or changing the visible feed.
  useEffect(() => {
    if (!ready || !online) return;
    let worker: Worker | undefined;
    let appliedRevision = recordingRevision();
    const timer = window.setInterval(() => {
      const entry = cache.items?.[0];
      const genreRevision = candidateGenreRevision();
      const source = genreRequest.current;
      if (!source || !entry || entry.key !== key || pending.current || worker || !source.current())
        return;
      const copies = recordingRevision();
      if (entry.genreRevision === genreRevision) {
        if (identities.length < 2 || appliedRevision === copies) return;
        appliedRevision = copies;
        const picks = applyPreferredCopies(entry.feed.picks, source.provider);
        if (picks !== entry.feed.picks) {
          entry.feed = { ...entry.feed, picks };
          void storeHome({ accountKey, scope, feed: entry.feed });
        }
        return;
      }
      const job = new Worker(new URL('./personalRanking.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker = job;
      job.onerror = (event) => {
        job.terminate();
        worker = undefined;
        console.error('后台个性化推荐更新失败', event.message);
      };
      const request = source.build();
      job.onmessage = (event: MessageEvent<Feed['picks']>) => {
        job.terminate();
        worker = undefined;
        if (cache.items?.[0] !== entry || pending.current || !source.current()) return;
        const previous = entry.feed;
        const ranked = event.data;
        for (const mix of ranked.dailyMixes) {
          const cover = previous.picks.dailyMixes.find((m) => m.lead?.key === mix.lead?.key)?.cover;
          if (!mix.cover && cover) mix.cover = cover;
        }
        let picks = {
          ...withArtistStations(previous.picks, ranked.artistStations),
          dailyMixes: ranked.dailyMixes,
        };
        if (identities.length > 1) {
          picks = applyPreferredCopies(picks, source.provider);
          appliedRevision = recordingRevision();
        }
        const next = { ...previous, picks };
        homeCache().items = [{ ...entry, feed: next, genreRevision }];
        void storeHome({ accountKey, scope, feed: next });
      };
      job.postMessage(request);
    }, 15000);
    return () => {
      window.clearInterval(timer);
      worker?.terminate();
      genreRequest.current = undefined;
    };
  }, [ready, online, accounts, accountKey, scope, key, cache, identities.length]);
  // Navigation alone must not cancel an in-flight refresh.
  useEffect(() => {
    return () => {
      pending.current?.();
      pending.current = undefined;
    };
  }, [ready, accounts, revision, key, cache]);
  const visit = visible && ready ? scope : undefined;
  const [lastVisit, setLastVisit] = useState(visit);
  if (visit !== lastVisit) {
    setLastVisit(visit);
    if (visit && cached?.scope === visit) setFeed(excludePlayingAlbum(cached.feed));
  }
  useEffect(() => {
    if (!ready || pending.current) return;
    const savedFeed = cache.items?.[0];
    const requested = visible && manual.current;
    manual.current = false;
    const previous = savedFeed?.scope === scope ? savedFeed.feed : undefined;
    // Opening a cached home never starts ranking, even if it is already stale.
    if (visible && previous && !requested) {
      setLoading(false);
      return;
    }
    let genreRevision = candidateGenreRevision();
    if (!visible && (!savedFeed || (savedFeed.key === key && cache.expiresAt > Date.now()))) return;
    const onHome = () => useNavigationStore.getState().currentPage === 'home';
    function publish(result: Feed, stale = false) {
      const next = excludePlayingAlbum(result);
      cache.items = [{ key, scope, feed: next, genreRevision }];
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      cache.expiresAt = stale ? 0 : Math.min(midnight.getTime(), Date.now() + 3600000);
      if (onHome()) setFeed(next);
    }
    let cancelled = false;
    const epoch = catalogGeneration();
    const active = () => !cancelled && epoch === catalogGeneration();
    let worker: Worker | undefined;
    const rank = (request: RankingRequest) =>
      new Promise<Feed['picks']>((resolve, reject) => {
        worker ??= new Worker(new URL('./personalRanking.worker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (event: MessageEvent<Feed['picks']>) => resolve(event.data);
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage(request);
      });
    const started = Date.now();
    const stage = (name: string) => {
      if (import.meta.env?.DEV) console.debug('[推荐阶段]', name, Date.now() - started, 'ms');
    };
    async function load(retried = false): Promise<void> {
      if (!retried) {
        if (onHome() && !previous) setFeed(undefined);
        setLoading(onHome());
      }
      setError('');
      const cutoff = Date.now();
      const date = new Date(cutoff);
      const round =
        Math.floor((cutoff - date.getTimezoneOffset() * 60000) / 86400000) + revision * 100003;
      const connected = online ? accounts.filter((a) => a.connected && !a.expired) : [];
      if (!retried && visible && !requested && connected.length && !previous) {
        const snapshot = await restoreHome(accountKey, scope);
        if (!active()) return;
        if (snapshot) {
          publish(snapshot, true);
          return;
        }
      }
      const [profile, blocked] = await Promise.all([
        invokeLocal<Profile>('history.recommendationProfile', { online }),
        historyService.dislikedSongs(),
      ]);
      if (!active()) return;
      const weights = loadRankingWeights();
      const lovedArtists = [...useLibraryStore.getState().favoriteArtists.values()].map(
        (artist) => artist.name,
      );
      const local = await rank({ profile, blocked, lovedArtists, cutoff, round, weights });
      if (!active()) return;
      stage('本地排序');
      const seeds = local.releaseArtists;
      const initial = { picks: local, releases: [], cutoff, seeds };
      if (!connected.length) {
        publish(initial);
        return;
      }
      if (onHome() && !previous) setFeed(initial);
      const hasAlternateProviders = connected.some((a) => a.provider !== 'netease');
      const earlyStyles = preferredStyles(profile, [], new Set(), new Map());
      // Cold starts can use a small slice from any provider while the full sync continues.
      const completedResults: CatalogResult[] = [];
      const previews = new Map<MusicProvider, Pick<CatalogResult, 'songs' | 'saved' | 'current'>>();
      let progressivePromise: Promise<void> = Promise.resolve();
      let previewQueued = false;
      let displayed = false;
      let finishedAll = false;
      const scheduleProgressive = () => {
        if (!active() || !visible || previous || finishedAll || previewQueued || displayed) return;
        previewQueued = true;
        progressivePromise = progressivePromise.then(async () => {
          previewQueued = false;
          if (!active() || finishedAll || displayed) return;
          const snap = [...completedResults];
          const chunks = [...snap, ...previews.values()];
          const pExtra = chunks.flatMap((r) => r.songs);
          if (!pExtra.length) return;
          const pSaved = new Set(chunks.flatMap((r) => [...r.saved]));
          const pSignals = snap.flatMap((r) => r.signals);
          const pCovers = collectArtistCovers(snap);
          const pAlbums = new Map<string, Release>();
          for (const item of snap.flatMap((r) => r.releases)) {
            const rKey =
              albumIdentity(item.album.name, '', item.album.artists) +
              '/' +
              new Date(item.date).getFullYear();
            if (!pAlbums.has(rKey) || item.provider === preferred) pAlbums.set(rKey, item);
          }
          const pPicks = await rank({
            preferredProvider: preferred,
            genreHints: cachedGenreHints(profile.songs, pExtra),
            playlistGenres: new Map(snap.flatMap((r) => [...r.genreHints])),
            related: snap.flatMap((r) => r.related),
            extra: pExtra,
            saved: pSaved,
            signals: pSignals,
            weights,
            artistCovers: pCovers,
          });
          if (
            !active() ||
            finishedAll ||
            !onHome() ||
            !pPicks.personalMix.songs.length ||
            chunks.some((chunk) => !chunk.current())
          )
            return;
          displayed = true;
          stage('首批在线推荐');
          setFeed({
            picks: pPicks,
            releases: [...pAlbums.values()].sort((a, b) => b.date - a.date),
            cutoff,
            seeds: [...new Set(snap.flatMap((r) => r.selected))],
          });
        });
      };
      const [results, moodPools]: [CatalogResult[], MoodPools] = await Promise.all([
        Promise.all(
          connected.map((a) =>
            personalCatalog(
              a,
              seeds,
              local.playlistArtists,
              local.discoveryArtists,
              round,
              active,
              local.seedTracks,
              hasAlternateProviders,
              [...profile.songs, ...blocked],
              !previous && visible
                ? (songs, saved, current) => {
                    if (finishedAll || displayed || !active()) return;
                    previews.set(a.provider, { songs, saved, current });
                    scheduleProgressive();
                  }
                : undefined,
            ).then((res) => {
              stage(a.provider);
              completedResults.push(res);
              previews.delete(a.provider);
              scheduleProgressive();
              return res;
            }),
          ),
        ),
        personalMoodRecall(connected, earlyStyles, active),
      ]);
      finishedAll = true;
      stage('平台与心情候选');
      await progressivePromise;
      if (!active()) return;
      const directories = results.map((result) => result.current);
      const currentDirectories = () => directories.every((current) => current());
      // Reuse the refresh's worker, but never publish a superseded playlist snapshot.
      const retry = () => {
        if (!retried) return load(true);
        if (onHome()) {
          setFeed(previous ?? initial);
          setError(i18n.t('home.playlistsUpdated'));
        }
      };
      if (!currentDirectories()) return retry();
      const partial = results.some((r) => r.failed);
      if (partial && onHome()) setError(i18n.t('home.partlyFailed'));
      if (partial && previous) return;
      const extra = results.flatMap((r) => r.songs);
      const saved = new Set(results.flatMap((r) => [...r.saved]));
      const signals = results.flatMap((r) => r.signals);
      const albums = new Map<string, Release>();
      for (const item of results.flatMap((r) => r.releases)) {
        const key =
          albumIdentity(item.album.name, '', item.album.artists) +
          '/' +
          new Date(item.date).getFullYear();
        if (!albums.has(key) || item.provider === preferred) albums.set(key, item);
      }
      const releases = [...albums.values()].sort((a, b) => b.date - a.date);
      const artistCovers = collectArtistCovers(results);
      const providers = connected
        .map((a) => a.provider)
        .sort((a, b) => Number(b === preferred) - Number(a === preferred));
      await cachedGenreAlbums({
        profile,
        extra,
        saved,
        providers,
        seeds: [...new Set([...local.artists.map(artistKey), ...seeds])].filter(Boolean),
        sources: results.map(({ provider, links, similarById }) => ({
          provider,
          links,
          similarById,
        })),
      });
      if (!active()) return;
      if (!currentDirectories()) return retry();
      genreRevision = candidateGenreRevision();
      const catalog = {
        preferredProvider: providers[0],
        playlistGenres: new Map(results.flatMap((r) => [...r.genreHints])),
        related: results.flatMap((r) => r.related),
        extra,
        saved,
        signals,
        weights,
        artistCovers,
        moodPools,
      };
      let picks = await rank({
        ...catalog,
        genreHints: personalGenres(profile.songs, extra, saved),
      });
      if (!active()) return;
      if (!currentDirectories()) return retry();
      stage('完整排序');
      startMixRecall(picks.tasteCommunities, blocked, round);
      const previousCurrent = genreRequest.current?.current() ?? true;
      genreRequest.current = {
        current: currentDirectories,
        provider: providers[0],
        build: () => {
          const data = stationMetadata();
          const mix = mixMetadata();
          return {
            profile,
            blocked,
            lovedArtists,
            cutoff,
            round,
            ...catalog,
            extra: [...extra, ...(data?.songs ?? []), ...(mix?.songs ?? [])],
            signals: [...signals, ...(mix?.signals ?? [])],
            related: data ? [...catalog.related, ...data.related] : catalog.related,
            artistCovers: new Map([...artistCovers, ...(data?.covers ?? [])]),
            genreHints: cachedGenreHints(profile.songs, extra),
          };
        },
      };
      // Keep complete cached stations until the idle metadata pass has ranked their replacements.
      if (
        previous &&
        previousCurrent &&
        savedFeed?.key === key &&
        previous.picks.artistStations.length > picks.artistStations.length
      )
        picks = withArtistStations(picks, previous.picks.artistStations);
      if (providers.length > 1) picks = applyPreferredCopies(picks, providers[0], true);
      const artistSources: Record<string, PortraitSource> = {};
      const artistCards = [
        ...picks.similarArtistShelves.flatMap((shelf) =>
          shelf.anchor ? [shelf.anchor, ...shelf.songs] : shelf.songs,
        ),
      ];
      for (const song of artistCards) {
        if (!song.path || artistSources[song.path]) continue;
        const link = song.online?.artists?.[0];
        const name = normalize(link?.name || song.artist);
        for (const { provider, links } of results) {
          if (song.online && provider !== song.online.provider) continue;
          const matched = links.get(name);
          const id = link?.id || matched?.id;
          if (!id) continue;
          const cover = (matched?.id === id ? matched.cover : undefined) ?? artistCovers.get(name);
          artistSources[song.path] = { provider, id, cover };
          if (cover) break;
        }
      }
      const next = {
        artistSources,
        picks,
        releases,
        cutoff,
        seeds: [...new Set(results.flatMap((r) => r.selected))],
      };
      stage('完整首页');
      publish(next, partial);
      const persist = picks.personalMix.songs.length && (extra.length || releases.length);
      if (persist) void storeHome({ accountKey, scope, feed: next });
      const current = () =>
        currentDirectories() && homeCache() === cache && cache.items?.[0]?.feed.cutoff === cutoff;
      const portraits = picks.dailyMixes.map(async ({ lead, cover }) => {
        if (!lead?.key || cover) return;
        try {
          const url = await loadPortrait(lead, results, current);
          if (!url || !current()) return;
          artistCovers.set(lead.key, url);
          const update = (feed: Feed): Feed => ({
            ...feed,
            picks: {
              ...feed.picks,
              dailyMixes: feed.picks.dailyMixes.map((m) =>
                m.lead?.key === lead.key && !m.cover ? { ...m, cover: url } : m,
              ),
            },
          });
          const entry = cache.items![0];
          entry.feed = update(entry.feed);
          setFeed((shown) => (shown?.cutoff === cutoff ? update(shown) : shown));
          return true;
        } catch (error) {
          if (error !== paused) console.warn('合辑头像获取失败', error);
        }
      });
      void Promise.all(portraits).then((updated) => {
        if (persist && updated.some(Boolean) && current())
          void storeHome({ accountKey, scope, feed: cache.items![0].feed });
      });
    }
    const start = () => {
      pending.current = () => {
        cancelled = true;
        worker?.terminate();
      };
      void load()
        .catch((reason: unknown) => {
          if (active()) {
            console.error('个性化推荐生成失败', reason);
            if (onHome()) setError(i18n.t('home.failed'));
          }
        })
        .finally(() => {
          worker?.terminate();
          if (!cancelled) {
            pending.current = undefined;
            setLoading(false);
          }
        });
    };
    if (visible) {
      start();
      return;
    }
    // Coming back sooner runs this effect again, which decides whether home has to load.
    const timer = window.setTimeout(start, LEAVE_REFRESH_DELAY);
    return () => window.clearTimeout(timer);
  }, [ready, accounts, online, visible, revision, key, scope, accountKey, cache, preferred]);
  if (!ready && feed) setFeed(undefined);
  const refresh = useCallback(() => {
    manual.current = true;
    homeCache().expiresAt = 0;
    setRevision((r) => r + 1);
  }, []);
  // Navigation re-renders this hook; a stable value keeps every shelf out of that render.
  return useMemo(
    () => (ready ? { feed, loading, error, refresh } : undefined),
    [ready, feed, loading, error, refresh],
  );
}
