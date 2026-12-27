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
import {
  createContext,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useHomeAccounts } from '@/features/home/useHomeAccounts';
import {
  isPersonalizedActive,
  useOnlineMusicSettings,
} from '@/features/online-music/useOnlineMusicSettings';
import { useNavigationStore } from '@/store/useNavigationStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { invokeLocal } from '@/services/localService';
import { listenDesktopEvent } from '@/services/eventService';
import { historyService, type ListenUpdate } from '@/services/historyService';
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
  type Profile,
  type Selection,
} from '@/features/home/personalRecommendations';
import {
  loadRankingWeights,
  saveRankingWeights,
  updateRankingWeights,
} from '@/features/home/personalRankingModel';
import type { RankingRequest, Snapshot } from '@/features/home/personalRanking.worker';
import type { SongMetadata } from '@/types';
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
  recommendationEntry<{
    key: string;
    scope: string;
    feed: Feed;
    genreRevision: number;
    partial: boolean;
  }>('personal/home');
const catalogWarning = (partial: boolean) => (partial ? i18n.t('home.partlyFailed') : '');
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
// A restored home has selections but no in-memory provider catalogue.
function savedCandidates(picks: Feed['picks'], providers: Set<MusicProvider>) {
  const songs = new Map<string, SongMetadata>();
  for (const list of [
    picks.personalMix,
    ...picks.dailyMixes,
    ...picks.mixes,
    ...picks.stations,
    ...picks.moods,
    ...picks.memories,
    ...picks.shelves,
  ]) {
    for (const song of list.songs) {
      if (song.path && song.online && providers.has(song.online.provider))
        songs.set(song.path, song);
    }
  }
  return songs;
}

function collectArtistCovers(results: CatalogResult[]) {
  const covers = new Map<string, string>(stationMetadata()?.covers ?? []);
  for (const { links } of results)
    for (const [key, link] of links)
      if (link.cover && !covers.has(key)) covers.set(key, link.cover);
  return covers;
}

function withMixPortrait(feed: Feed, key: string, cover: string): Feed {
  const { dailyMixes } = feed.picks;
  const missing = (mix: Selection) => mix.lead?.key === key && !mix.cover;
  if (!dailyMixes.some(missing)) return feed;
  return {
    ...feed,
    picks: {
      ...feed.picks,
      dailyMixes: dailyMixes.map((mix) => (missing(mix) ? { ...mix, cover } : mix)),
    },
  };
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
export const HOME_ALGORITHM_VERSION = 'home-3-hybrid-mmr';
export const PersonalHomeContext = createContext<ReturnType<typeof usePersonalHome>>(undefined);
const offlineAccounts: OnlineAccount[] = [];
/** Keeps the refresh that follows leaving the home page out of the page transition. */
const LEAVE_REFRESH_DELAY = 1000;

export function usePersonalHome(playerFrozen: boolean) {
  const enabled = useOnlineMusicSettings(isPersonalizedActive);
  const online = useOnlineMusicSettings((s) => s.enabled);
  const { accounts: loaded } = useHomeAccounts(enabled && online);
  const accounts = online ? (loaded ?? offlineAccounts) : offlineAccounts;
  const ready = enabled && (!online || !!loaded);
  const manual = useRef(false);
  const listenDirty = useRef(false);
  const [listenRevision, setListenRevision] = useState(0);
  const pending = useRef<(() => void) | undefined>(undefined);
  const genreRequest = useRef<
    | {
        provider: MusicProvider;
        results: CatalogResult[];
        current: () => boolean;
        snapshot: Snapshot;
        build: (snapshot: Snapshot) => RankingRequest;
        saveWithPortraits: (feed: Feed) => void;
      }
    | undefined
  >(undefined);
  const visible = useNavigationStore((s) => s.currentPage === 'home');
  const covered = useNavigationStore((s) => s.homeOverlayEntered) || playerFrozen;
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
    HOME_ALGORITHM_VERSION,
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
  // Keep the features of the actual selection, even after home ranks another copy of a song.
  const decisions = useRef(new Map<string, NonNullable<Selection['meta']>>());
  const rememberDecision = useCallback((id: string, item: Selection) => {
    if (!item.meta) return;
    const recent = decisions.current;
    recent.set('recommendation:' + id, item.meta);
    if (recent.size > 32) recent.delete(recent.keys().next().value!);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const recent = decisions.current;
    const reset = () => {
      window.clearTimeout(timer);
      recent.clear();
      listenDirty.current = false;
    };
    const listener = listenDesktopEvent<ListenUpdate>('history:listen-updated', ({ payload }) => {
      const { media_path, recommendation_ref, listened_ms, duration_ms, end_reason, skipped } =
        payload;
      const features = recommendation_ref && recent.get(recommendation_ref)?.[media_path]?.features;
      if (end_reason && features && listened_ms >= 2000) {
        const ratio = duration_ms ? listened_ms / duration_ms : 0;
        if (ratio >= 0.6 || listened_ms >= 90000) {
          saveRankingWeights(updateRankingWeights(loadRankingWeights(), features, 1));
        } else if (skipped && listened_ms < 20000 && ratio < 0.25) {
          saveRankingWeights(updateRankingWeights(loadRankingWeights(), features, 0));
        }
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        listenDirty.current = true;
        if (!pending.current) setListenRevision((r) => r + 1);
      }, 1500);
    });
    window.addEventListener('cerise:history-changed', reset);
    return () => {
      reset();
      window.removeEventListener('cerise:history-changed', reset);
      void listener.then((stop) => stop());
    };
  }, [enabled]);
  useEffect(() => {
    return usePlayerStore.subscribe((player, previous) => {
      if (!player.isPlaying || (previous.isPlaying && previous.metadata === player.metadata))
        return;
      // The cached feed may already belong to the next visit.
      setFeed((shown) => shown && excludePlayingAlbum(shown));
    });
  }, []);
  const [loading, setLoading] = useState(!feed);
  const [error, setError] = useState(() =>
    catalogWarning(cached?.scope === scope && cached.partial),
  );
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
  // Apply pending and newly ranked results under the cover. The return animation measures
  // the resumed home before popping the detail, so its layout must stay put on exit.
  function showCachedHome() {
    const latest = cache.items?.[0];
    if (latest?.scope !== scope) return;
    setFeed(excludePlayingAlbum(latest.feed));
    setError(catalogWarning(latest.partial));
  }
  const visit = visible && ready ? scope : undefined;
  const [lastVisit, setLastVisit] = useState({ scope: visit, covered });
  if (visit !== lastVisit.scope || covered !== lastVisit.covered) {
    setLastVisit({ scope: visit, covered });
    if (visit && (visit !== lastVisit.scope || covered)) showCachedHome();
  }
  const syncCoveredHome = useEffectEvent(() => {
    if (visit && covered) showCachedHome();
  });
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
          syncCoveredHome();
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
      const request = source.build(source.snapshot);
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
        syncCoveredHome();
        source.saveWithPortraits(next);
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
  useEffect(() => {
    if (!ready || pending.current) return;
    const savedFeed = cache.items?.[0];
    const requested = visible && manual.current;
    const historyChanged = listenDirty.current;
    manual.current = false;
    let previous = savedFeed?.scope === scope ? savedFeed.feed : undefined;
    if (visible && previous && !requested && !historyChanged) {
      setLoading(false);
      return;
    }
    let genreRevision = candidateGenreRevision();
    if (
      !visible &&
      (!savedFeed || (!historyChanged && savedFeed.key === key && cache.expiresAt > Date.now()))
    )
      return;
    const onHome = () => useNavigationStore.getState().currentPage === 'home';
    // Only fill an empty home or a manual refresh in front of the user.
    const showNow = () => onHome() && (!previous || requested);
    function publish(result: Feed, { expiresAt = Date.now() + 3600000, partial = false } = {}) {
      const next = excludePlayingAlbum(result);
      cache.items = [{ key, scope, feed: next, genreRevision, partial }];
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      cache.expiresAt = partial ? 0 : Math.min(midnight.getTime(), expiresAt);
      if (showNow()) {
        setFeed(next);
        setError(catalogWarning(partial));
      } else syncCoveredHome();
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
        setLoading(onHome() && (!historyChanged || requested || !previous));
      }
      if (showNow()) setError('');
      const cutoff = Date.now();
      const date = new Date(cutoff);
      const round =
        Math.floor((cutoff - date.getTimezoneOffset() * 60000) / 86400000) + revision * 100003;
      const connected = online ? accounts.filter((a) => a.connected && !a.expired) : [];
      if (!retried && visible && !requested && !historyChanged && connected.length && !previous) {
        const restored = await restoreHome(accountKey, scope);
        if (!active()) return;
        if (restored) {
          // A listen may have ended during shutdown, after the last saved home.
          publish(restored, { expiresAt: 0 });
          previous = restored;
          setLoading(false);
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
      const snapshot = { profile, blocked, lovedArtists, cutoff, round, weights };
      const source = genreRequest.current;
      // Re-rank cached candidates without extending the catalogue's lifetime.
      if (
        historyChanged &&
        !requested &&
        previous &&
        savedFeed?.key === key &&
        cache.expiresAt > cutoff &&
        source?.current()
      ) {
        let picks = await rank(source.build(snapshot));
        if (!active()) return;
        if (source.current()) {
          source.snapshot = snapshot;
          if (connected.length > 1) picks = applyPreferredCopies(picks, source.provider);
          const next = { ...previous, picks, cutoff };
          publish(next, { expiresAt: cache.expiresAt });
          source.saveWithPortraits(next);
          return;
        }
      }
      const local = await rank(snapshot);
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
      const [scans, moodPools] = await Promise.all([
        Promise.allSettled(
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
      let partial = false;
      const missing = new Set<MusicProvider>();
      const results: CatalogResult[] = [];
      for (const [index, scan] of scans.entries()) {
        const provider = connected[index].provider;
        if (scan.status === 'fulfilled' && !scan.value.failed) {
          results.push(scan.value);
          continue;
        }
        partial = true;
        if (scan.status === 'rejected')
          console.warn('个性化推荐曲库读取失败', provider, scan.reason);
        const prior = source?.results.find(
          (r) => r.provider === provider && !r.failed && r.current(),
        );
        if (prior) results.push(prior);
        else {
          missing.add(provider);
          if (scan.status === 'fulfilled') results.push(scan.value);
        }
      }
      const directories = results.map((result) => result.current);
      const currentDirectories = () => directories.every((current) => current());
      // Reuse the refresh's worker, but never publish a superseded playlist snapshot.
      const retry = () => {
        if (!retried) return load(true);
        if (showNow()) {
          setFeed(previous ?? initial);
          setError(i18n.t('home.playlistsUpdated'));
        }
      };
      if (!currentDirectories()) return retry();
      const extra = results.flatMap((r) => r.songs);
      if (previous && missing.size) {
        const fallback = savedCandidates(previous.picks, missing);
        for (const song of extra) if (song.path) fallback.delete(song.path);
        extra.push(...fallback.values());
      }
      const saved = new Set(results.flatMap((r) => [...r.saved]));
      const signals = results.flatMap((r) => r.signals);
      const albums = new Map<string, Release>();
      const previousReleases = previous?.releases.filter((r) => missing.has(r.provider)) ?? [];
      for (const item of [...previousReleases, ...results.flatMap((r) => r.releases)]) {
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
        results,
        snapshot,
        saveWithPortraits,
        build: (latest) => {
          const data = stationMetadata();
          const mix = mixMetadata();
          return {
            ...catalog,
            ...latest,
            extra: [...extra, ...(data?.songs ?? []), ...(mix?.songs ?? [])],
            signals: [...signals, ...(mix?.signals ?? [])],
            related: data ? [...catalog.related, ...data.related] : catalog.related,
            artistCovers: new Map([...artistCovers, ...(data?.covers ?? [])]),
            genreHints: cachedGenreHints(latest.profile.songs, extra),
          };
        },
      };
      // Keep complete cached stations until the idle metadata pass has ranked their replacements.
      if (
        !historyChanged &&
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
      publish(next, { partial });
      saveWithPortraits(next);

      function saveWithPortraits(feed: Feed) {
        const persist = feed.picks.personalMix.songs.length && (extra.length || releases.length);
        if (persist) void storeHome({ accountKey, scope, feed });
        // Portraits belong to the catalogue, even when a newer ranking changes the cutoff.
        const current = () =>
          genreRequest.current?.results === results &&
          currentDirectories() &&
          homeCache() === cache &&
          cache.items?.[0]?.scope === scope;
        const portraits = feed.picks.dailyMixes.map(async ({ lead, cover }) => {
          if (!lead?.key || cover || !results.length) return;
          try {
            const url = artistCovers.get(lead.key) ?? (await loadPortrait(lead, results, current));
            if (!url || !current()) return;
            artistCovers.set(lead.key, url);
            const entry = cache.items![0];
            const updated = withMixPortrait(entry.feed, lead.key, url);
            setFeed((shown) => shown && withMixPortrait(shown, lead.key, url));
            if (updated === entry.feed) return;
            entry.feed = updated;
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
    }
    const start = () => {
      listenDirty.current = false;
      pending.current = () => {
        cancelled = true;
        if (historyChanged) listenDirty.current = true;
        worker?.terminate();
      };
      void load()
        .catch((reason: unknown) => {
          if (active()) {
            console.error('个性化推荐生成失败', reason);
            if (showNow()) setError(i18n.t('home.failed'));
          }
        })
        .finally(() => {
          worker?.terminate();
          if (!cancelled) {
            pending.current = undefined;
            setLoading(false);
            if (listenDirty.current) setListenRevision((r) => r + 1);
          }
        });
    };
    if (visible || historyChanged) {
      start();
      return;
    }
    // Coming back sooner runs this effect again, which decides whether home has to load.
    const timer = window.setTimeout(start, LEAVE_REFRESH_DELAY);
    return () => window.clearTimeout(timer);
  }, [
    ready,
    accounts,
    online,
    visible,
    revision,
    listenRevision,
    key,
    scope,
    accountKey,
    cache,
    preferred,
  ]);
  if (!ready && feed) setFeed(undefined);
  const refresh = useCallback(() => {
    manual.current = true;
    homeCache().expiresAt = 0;
    setRevision((r) => r + 1);
  }, []);
  // Navigation re-renders this hook; a stable value keeps every shelf out of that render.
  return useMemo(
    () => (ready ? { feed, loading, error, refresh, rememberDecision } : undefined),
    [ready, feed, loading, error, refresh, rememberDecision],
  );
}
