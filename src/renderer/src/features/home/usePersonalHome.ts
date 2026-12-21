import {
  cachedGenreAlbums,
  cachedGenreHints,
  currentGenreAlbums,
  candidateGenreRevision,
  personalGenres,
} from '@/features/home/personalGenres';
import { mergeGenres, restoreHome, storeHome } from '@/features/home/personalSnapshot';
import { recommendationEntry } from '@/features/online-music/onlineRecommendationCache';
import { createContext, useEffect, useRef, useState } from 'react';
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
  discoveryKeys,
  normalize,
  type MoodPool,
  type Profile,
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
export function clearPersonalHome() {
  homeCache().items = undefined;
  void storeHome();
}
export const PersonalHomeContext = createContext<ReturnType<typeof usePersonalHome>>(undefined);
const offlineAccounts: OnlineAccount[] = [];
export function usePersonalHome() {
  const enabled = useOnlineMusicSettings(isPersonalizedActive);
  const online = useOnlineMusicSettings((s) => s.enabled);
  const { accounts: loaded } = useHomeAccounts(enabled && online);
  const accounts = online ? (loaded ?? offlineAccounts) : offlineAccounts;
  const ready = enabled && (!online || !!loaded);
  const manual = useRef(false);
  const pending = useRef<(() => void) | undefined>(undefined);
  const genreRequest = useRef<(() => RankingRequest) | undefined>(undefined);
  const visible = useNavigationStore((s) => s.currentPage === 'home');
  const library = useLibraryStore((s) => s.libraryVersion);
  const playlists = useLibraryStore((s) => s.playlistVersion);
  const favorites = useLibraryStore((s) => s.favoritesVersion);
  const disliked = useLibraryStore((s) => s.dislikedPaths);
  const [revision, setRevision] = useState(0);
  const identities = accounts
    .filter((a) => a.connected && !a.expired)
    .map((a) => a.provider + ':' + a.user_id)
    .sort();
  const accountKey = JSON.stringify(identities);
  const scope = JSON.stringify(['direct-genres-v1', online, accountKey, [...disliked].sort()]);
  const key = JSON.stringify([scope, library, playlists, favorites]);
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
    const timer = window.setInterval(() => {
      const entry = cache.items?.[0];
      const genreRevision = candidateGenreRevision();
      if (
        !genreRequest.current ||
        !entry ||
        entry.key !== key ||
        pending.current ||
        worker ||
        entry.genreRevision === genreRevision
      )
        return;
      const job = new Worker(new URL('./personalRanking.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker = job;
      job.onerror = (event) => {
        job.terminate();
        worker = undefined;
        console.error('流派推荐更新失败', event.message);
      };
      job.onmessage = (event: MessageEvent<Feed['picks']>) => {
        job.terminate();
        worker = undefined;
        if (cache.items?.[0] !== entry || pending.current) return;
        const previous = entry.feed;
        const shelves = mergeGenres(previous.picks.shelves, event.data.shelves, true);
        const next = { ...previous, picks: { ...previous.picks, shelves } };
        homeCache().items = [{ ...entry, feed: next, genreRevision }];
        void storeHome({ accountKey, scope, feed: next });
      };
      job.postMessage(genreRequest.current());
    }, 60000);
    return () => {
      window.clearInterval(timer);
      worker?.terminate();
      genreRequest.current = undefined;
    };
  }, [ready, online, accounts, accountKey, scope, key, cache, revision]);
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
    function publish(result: Feed, stale = false) {
      const next = excludePlayingAlbum(result);
      cache.items = [{ key, scope, feed: next, genreRevision }];
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      cache.expiresAt = stale ? 0 : Math.min(midnight.getTime(), Date.now() + 3600000);
      if (visible) setFeed(next);
    }
    let active = true;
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
    async function load() {
      if (visible && !previous) setFeed(undefined);
      setLoading(visible);
      setError('');
      const cutoff = Date.now();
      const date = new Date(cutoff);
      const round =
        Math.floor((cutoff - date.getTimezoneOffset() * 60000) / 86400000) + revision * 100003;
      const connected = online ? accounts.filter((a) => a.connected && !a.expired) : [];
      if (visible && !requested && connected.length && !previous) {
        const snapshot = await restoreHome(accountKey, scope);
        if (!active) return;
        if (snapshot) {
          publish(snapshot, true);
          return;
        }
      }
      const [profile, blocked] = await Promise.all([
        invokeLocal<Profile>('history.recommendationProfile', { online }),
        historyService.dislikedSongs(),
      ]);
      if (!active) return;
      const weights = loadRankingWeights();
      const local = await rank({ profile, blocked, cutoff, round, weights });
      if (!active) return;
      const seeds = local.releaseArtists;
      const initial = { picks: local, releases: [], cutoff, seeds };
      if (!connected.length) {
        publish(initial);
        return;
      }
      if (visible && !previous) setFeed(initial);
      const hasAlternateProviders = connected.some((a) => a.provider !== 'netease');
      const earlyStyles = preferredStyles(profile, [], new Set(), new Map());
      const [results, moodPools]: [
        Awaited<ReturnType<typeof personalCatalog>>[],
        Record<string, MoodPool>,
      ] = await Promise.all([
        Promise.all(
          connected.map((a) =>
            personalCatalog(
              a,
              seeds,
              local.playlistArtists,
              local.discoveryArtists,
              round,
              () => active,
              local.seedTracks,
              hasAlternateProviders,
            ),
          ),
        ),
        personalMoodRecall(connected, earlyStyles, () => active),
      ]);
      if (!active) return;
      const extra = results.flatMap((r) => r.songs);
      const saved = new Set(results.flatMap((r) => [...r.saved]));
      const signals = results.flatMap((r) => r.signals);
      const albums = new Map<string, Release>();
      for (const item of results.flatMap((r) => r.releases)) {
        const key = normalize(item.album.name) + '/' + normalize(item.album.artists[0]?.name ?? '');
        if (!albums.has(key)) albums.set(key, item);
      }
      const releases = [...albums.values()].sort((a, b) => b.date - a.date);
      const artistCovers = new Map<string, string>();
      for (const { links } of results) {
        for (const [name, link] of links) {
          if (link.cover && !artistCovers.has(name)) artistCovers.set(name, link.cover);
        }
      }
      const preferred = useOnlineMusicSettings.getState().provider;
      const providers = connected
        .map((a) => a.provider)
        .sort((a, b) => Number(b === preferred) - Number(a === preferred));
      const genreAlbums = await cachedGenreAlbums({ profile, extra, saved, providers });
      if (!active) return;
      genreRevision = candidateGenreRevision();
      const catalog = {
        genreProvider: providers[0],
        playlistGenres: new Map(results.flatMap((r) => [...r.genreHints])),
        related: results.flatMap((r) => r.related),
        extra,
        saved,
        signals,
        weights,
        artistCovers,
        moodPools,
      };
      const picks = await rank({
        ...catalog,
        genreAlbums,
        genreHints: personalGenres(profile.songs, extra, saved),
      });
      if (!active) return;
      genreRequest.current = () => ({
        profile,
        blocked,
        cutoff,
        round,
        ...catalog,
        genreAlbums: currentGenreAlbums(),
        genreHints: cachedGenreHints(profile.songs, extra),
      });
      const partial = results.some((r) => r.failed);
      if (previous) picks.shelves = mergeGenres(previous.picks.shelves, picks.shelves, partial);
      const artistSources: Record<string, PortraitSource> = {};
      for (const song of picks.artists) {
        const link = song.online?.artists?.[0];
        const name = normalize(link?.name || song.artist);
        for (const { provider, links } of results) {
          if (song.online && provider !== song.online.provider) continue;
          const matched = links.get(name);
          const id = link?.id || matched?.id;
          if (!id || !song.path) continue;
          const cover = matched?.id === id ? matched.cover : undefined;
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
      if (partial) {
        if (!previous) publish(next, true);
        else {
          const merged = { ...previous, picks: { ...previous.picks, shelves: picks.shelves } };
          homeCache().items = [{ key, scope, feed: merged, genreRevision }];
          void storeHome({ accountKey, scope, feed: merged });
        }
        if (visible) setError('部分在线曲目加载失败');
      } else publish(next);
      if (
        (!partial || !previous) &&
        picks.personalMix.songs.length &&
        (extra.length || releases.length)
      )
        void storeHome({ accountKey, scope, feed: next });
    }
    pending.current = () => {
      active = false;
      worker?.terminate();
    };
    void load()
      .catch((reason: unknown) => {
        if (active) {
          console.error('个性化推荐生成失败', reason);
          if (visible) setError('无法生成个性化推荐');
        }
      })
      .finally(() => {
        worker?.terminate();
        if (active) {
          pending.current = undefined;
          setLoading(false);
        }
      });
  }, [ready, accounts, online, visible, revision, key, scope, accountKey, cache]);
  if (!ready && feed) setFeed(undefined);
  if (!ready) return undefined;
  return {
    feed,
    loading,
    error,
    refresh: () => {
      manual.current = true;
      homeCache().expiresAt = 0;
      setRevision((r) => r + 1);
    },
  };
}
