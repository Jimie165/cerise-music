import { createPortal } from 'react-dom';
import { useNavigationStore } from '@/store/useNavigationStore';
import type { ViewState } from '@/store/useNavigationStore';
import { goBackOnlineDetail, isOnlineDetailTarget } from '@/features/online-music/onlineNavigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  IoChevronBack,
  IoCheckmark,
  IoClose,
  IoCloudOutline,
  IoLogInOutline,
  IoLogOutOutline,
  IoLibraryOutline,
  IoPlay,
  IoQrCodeOutline,
  IoRefresh,
  IoSearch,
  IoShuffle,
  IoOptionsOutline,
} from 'react-icons/io5';
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
  Popover,
  PopoverButton,
  PopoverPanel,
} from '@headlessui/react';
import clsx from 'clsx';
import { toast } from 'react-hot-toast';
import PageContainer from '@/components/layout/PageContainer';
import SongListView from '@/features/library/components/SongListView';
import type { SongMetadata } from '@/types';
import MenuDismiss from '@/components/common/MenuDismiss';
import {
  dropdownItemClassName,
  dropdownPanelClassName,
  MenuGlass,
} from '@/components/common/MenuSurface';
import { pageMotion } from '@/utils/viewTransition';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import OnlineMusicCover from '@/features/online-music/OnlineMusicCover';
import OnlinePlaylistGrid from '@/features/online-music/OnlinePlaylistGrid';
import OnlineSearchResults from '@/features/online-music/OnlineSearchResults';
import { useSelectionStore } from '@/store/useSelectionStore';
import { useScrollBlur } from '@/hooks/useScrollBlur';
import {
  fetchAllPlaylistTracks,
  findOnlinePlaylist,
  onlineMusicService,
  onlineTrackMetadata,
  playlistQueueFromSelection,
} from '@/features/online-music/onlineMusicService';
import { musicProviders } from '@/features/online-music/types';
import type {
  MusicProvider,
  OnlineAccount,
  OnlineLogin,
  OnlinePage,
  OnlinePlaylist,
  OnlineQuality,
  OnlineTrack,
} from '@/features/online-music/types';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { switchCurrentOnlineQuality } from '@/features/online-music/switchCurrentOnlineQuality';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';
import MusicPlatformIcon from '@/features/online-music/MusicPlatformIcon';

const qualityNames: Record<OnlineQuality, string> = {
  standard: '标准音质',
  high: '高品质优先',
  lossless: '无损优先',
  hires: '高解析度无损',
};
const errorMessage = (error: unknown) =>
  typeof error === 'string' ? error : error instanceof Error ? error.message : '请求失败，请重试';
const circleButtonClass =
  'grid size-8 place-items-center rounded-full bg-on-surface/6 text-lg text-primary transition-[background-color,scale] duration-150 hover:bg-on-surface/10 active:scale-95 disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none';

function QualitySelector({
  quality,
  changingQuality,
  onChange,
}: {
  quality: OnlineQuality;
  changingQuality: boolean;
  onChange: (q: OnlineQuality) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const options: { value: OnlineQuality; label: string; badge: string }[] = [
    { value: 'hires', label: '高解析度无损', badge: 'Hi-Res' },
    { value: 'lossless', label: '无损优先', badge: 'Lossless' },
    { value: 'high', label: '高品质优先', badge: 'HQ' },
    { value: 'standard', label: '标准音质', badge: 'Standard' },
  ];

  return (
    <Menu as="div" className="relative">
      {({ open, close }) => (
        <>
          <MenuDismiss open={open} menuRef={menuRef} triggerRef={triggerRef} onClose={close} />
          <MenuButton
            ref={triggerRef}
            disabled={changingQuality}
            aria-label={`偏好音质：${qualityNames[quality]}`}
            title={qualityNames[quality]}
            className={clsx(circleButtonClass, open && 'bg-on-surface/12')}
          >
            <IoOptionsOutline />
          </MenuButton>
          <MenuItems
            ref={menuRef}
            modal={false}
            transition
            anchor="bottom end"
            className={clsx('w-64', dropdownPanelClassName)}
          >
            <MenuGlass />
            <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">
              播放音质偏好
            </div>
            {options.map((option) => (
              <MenuItem key={option.value}>
                <button
                  type="button"
                  aria-pressed={quality === option.value}
                  onClick={() => onChange(option.value)}
                  className={dropdownItemClassName}
                >
                  <span className="flex items-center gap-2">
                    <span>{option.label}</span>
                    <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-outline-variant/40 text-on-surface-variant/70">
                      {option.badge}
                    </span>
                  </span>
                  {quality === option.value && <IoCheckmark className="text-sm shrink-0" />}
                </button>
              </MenuItem>
            ))}
          </MenuItems>
        </>
      )}
    </Menu>
  );
}

type Listing =
  | { kind: 'playlists' }
  | { kind: 'playlist'; playlist: OnlinePlaylist }
  | { kind: 'search'; query: string };
type ListingHistoryEntry = { listing: Listing; overlays: ViewState[] };
const initialListing: Listing = { kind: 'playlists' };
type PlaylistCacheEntry = {
  tracks: OnlineTrack[];
  complete: boolean;
  first: Promise<OnlinePage<OnlineTrack>>;
  all: Promise<OnlineTrack[]>;
};

function PlatformPanel({
  provider,
  account,
  refreshAccounts,
  accounts,
  onProviderChange,
  startingListing,
}: {
  provider: MusicProvider;
  account?: OnlineAccount;
  refreshAccounts: () => Promise<void>;
  accounts: OnlineAccount[];
  onProviderChange: (provider: MusicProvider, listing: Listing) => void;
  startingListing: Listing;
}) {
  const [query, setQuery] = useState(
    startingListing.kind === 'search' ? startingListing.query : '',
  );
  const [playlistQuery, setPlaylistQuery] = useState('');
  const [playlistSearchOpen, setPlaylistSearchOpen] = useState(false);
  const { isScrolled, topSentinelRef } = useScrollBlur({
    threshold: 0,
    rootMargin: '-112px 0px 0px 0px',
  });
  const pageRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const navigationId = useId();
  const [{ listing, history }, setNavigation] = useState<{
    listing: Listing;
    history: ListingHistoryEntry[];
  }>({
    listing: startingListing,
    history: startingListing.kind === 'search' ? [{ listing: initialListing, overlays: [] }] : [],
  });
  const overlayDepth = useNavigationStore((state) => state.overlayStack.length);
  const hasOnlineDetail = useNavigationStore(
    (state) =>
      state.currentPage === 'online-music' && !!state.activeOverlay?.type.startsWith('online_'),
  );
  const canGoBack = history.length > 0 || hasOnlineDetail;
  const headerHost = document.getElementById('online-music-header');
  const setListing = useCallback((next: Listing, pushHistory = false) => {
    const overlays = useNavigationStore
      .getState()
      .overlayStack.filter((view) => view.type.startsWith('online_'));
    setNavigation((previous) => ({
      listing: next,
      history: pushHistory
        ? [...previous.history, { listing: previous.listing, overlays }]
        : previous.history,
    }));
  }, []);
  const loadedListing = useRef<Listing | null>(null);
  const playlistTarget = useNavigationStore((state) => state.onlinePlaylistTarget);
  const [playlists, setPlaylists] = useState<OnlinePlaylist[]>([]);
  const [tracks, setTracks] = useState<OnlineTrack[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [prefetching, setPrefetching] = useState(false);
  const [error, setError] = useState('');
  const [login, setLogin] = useState<OnlineLogin | null>(null);
  const [loginStatus, setLoginStatus] = useState('');
  const [loginRetry, setLoginRetry] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [changingQuality, setChangingQuality] = useState(false);
  const request = useRef(0);
  const fetchingPage = useRef(false);
  const playlistCache = useRef(new Map<string, PlaylistCacheEntry>());
  const songs = useMemo(() => {
    const keyword = playlistQuery.trim().toLocaleLowerCase();
    return tracks
      .filter(
        (track) =>
          listing.kind !== 'playlist' ||
          !keyword ||
          `${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(keyword),
      )
      .map(onlineTrackMetadata);
  }, [tracks, playlistQuery, listing.kind]);
  const alive = useRef(true);
  const loginRequest = useRef(0);
  const loginKey = useRef<string | null>(null);

  const { playSong, shufflePlay } = usePlaybackActions();
  const quality = useOnlineMusicSettings((state) => state.quality);
  const setQuality = useOnlineMusicSettings((state) => state.setQuality);

  const providerMeta = musicProviders.find((item) => item.id === provider);
  const connected = Boolean(account?.connected);
  const loadedConnection = useRef(connected);

  const changeDefaultQuality = async (value: OnlineQuality) => {
    if (changingQuality || value === quality) return;
    setChangingQuality(true);
    setError('');
    try {
      const track = usePlayerStore.getState().metadata?.online;
      if (
        track &&
        !useOnlineMusicSettings.getState().trackQualities[`online://${track.provider}/${track.id}`]
      ) {
        await switchCurrentOnlineQuality(track, value);
      }
      setQuality(value);
    } catch (err) {
      if (alive.current) setError(errorMessage(err));
    } finally {
      if (alive.current) setChangingQuality(false);
    }
  };

  const preparePlaylist = useCallback(
    (playlist: OnlinePlaylist, refresh = false): PlaylistCacheEntry => {
      const cached = playlistCache.current.get(playlist.id);
      if (cached && !refresh) return cached;
      const first = onlineMusicService.tracks(provider, playlist.id, 1);
      const entry: PlaylistCacheEntry = {
        tracks: [],
        complete: false,
        first,
        all: first
          .then(async (result) => {
            entry.tracks = result.items;
            const tracks = result.has_more
              ? await fetchAllPlaylistTracks(
                  provider,
                  playlist.id,
                  () => alive.current && playlistCache.current.get(playlist.id) === entry,
                  playlist.count,
                )
              : result.items;
            entry.tracks = tracks;
            entry.complete = true;
            return tracks;
          })
          .catch((error) => {
            if (playlistCache.current.get(playlist.id) === entry)
              playlistCache.current.delete(playlist.id);
            throw error;
          }),
      };
      playlistCache.current.set(playlist.id, entry);
      void entry.all.catch(() => {});
      return entry;
    },
    [provider],
  );

  const load = useCallback(
    async (next: Listing, nextPage = 1, refresh = false) => {
      if (!alive.current || useOnlineMusicSettings.getState().provider !== provider) return;
      if (refresh) refreshFailedOnlineCovers();
      if (nextPage > 1 && fetchingPage.current) return;
      const id = ++request.current;
      fetchingPage.current = true;
      setLoading(true);
      setError('');
      if (nextPage === 1) {
        useSelectionStore.getState().clearSelection();
        pageRef.current?.closest<HTMLElement>('[data-scroll-viewport]')?.scrollTo({ top: 0 });
        setPlaylistQuery('');
        if (next.kind === 'search') setQuery(next.query);
        if (next.kind !== 'playlist') setPlaylistSearchOpen(false);
        loadedListing.current = next;
        setListing(next);
        setTracks([]);
        setPlaylists([]);
        setHasMore(false);
        setPage(1);
        setPlaying(null);
        setPrefetching(false);
      }
      try {
        if (next.kind === 'playlists') {
          const result = connected
            ? await onlineMusicService.playlists(provider, nextPage)
            : { items: [], has_more: false };
          if (!alive.current || id !== request.current) return;
          setPlaylists((previous) =>
            nextPage === 1
              ? result.items
              : [
                  ...previous,
                  ...result.items.filter((item) => !previous.some((p) => p.id === item.id)),
                ],
          );
          setHasMore(result.has_more);
          setTracks([]);
        } else if (next.kind === 'playlist') {
          const entry = preparePlaylist(next.playlist, refresh);
          const first = entry.complete ? entry.tracks : (await entry.first).items;
          if (!alive.current || id !== request.current) return;
          setTracks(first);
          setLoading(false);
          setHasMore(false);
          setPrefetching(!entry.complete);
          const all = await entry.all;
          if (!alive.current || id !== request.current) return;
          setTracks(all);
        } else {
          setHasMore(false);
        }
        setListing(next);
        setPage(nextPage);
      } catch (err) {
        if (alive.current && id === request.current) setError(errorMessage(err));
      } finally {
        if (id === request.current) {
          fetchingPage.current = false;
          if (alive.current) setLoading(false);
          if (alive.current) setPrefetching(false);
        }
      }
    },
    [provider, preparePlaylist, connected, setListing],
  );

  useEffect(() => {
    if (!playlistTarget || playlistTarget.provider !== provider) return;
    let disposed = false;
    void Promise.resolve().then(async () => {
      if (disposed) return;
      if (listing.kind === 'playlist' && listing.playlist.id === playlistTarget.id) {
        useNavigationStore.getState().setOnlinePlaylistTarget(null);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const playlist =
          playlists.find((item) => item.id === playlistTarget.id) ??
          (await findOnlinePlaylist(provider, playlistTarget.id, () => !disposed));
        if (disposed) return;
        if (!playlist) throw new Error('未找到该歌单，请刷新平台歌单后重试');
        useNavigationStore.getState().setOnlinePlaylistTarget(null);
        const next: Listing = { kind: 'playlist', playlist };
        setListing(next, true);
        void load(next);
      } catch (error) {
        if (disposed) return;
        useNavigationStore.getState().setOnlinePlaylistTarget(null);
        setLoading(false);
        setError(errorMessage(error));
      }
    });
    return () => {
      disposed = true;
    };
  }, [playlistTarget, provider, listing, playlists, load, setListing]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (loginKey.current)
        void onlineMusicService.cancelLogin(provider, loginKey.current).catch(() => {});
    };
  }, [provider]);

  useEffect(() => {
    if (playlistTarget?.provider === provider) return;
    let disposed = false;
    void Promise.resolve().then(() => {
      if (disposed) return;
      if (
        listing.kind === 'search' &&
        loadedListing.current?.kind === 'search' &&
        loadedListing.current.query === listing.query &&
        loadedConnection.current === connected
      ) {
        loadedListing.current = listing;
        return;
      }
      if (loadedListing.current !== listing || loadedConnection.current !== connected) {
        loadedConnection.current = connected;
        void load(listing);
      }
    });
    return () => {
      disposed = true;
    };
  }, [listing, load, connected, playlistTarget, provider]);

  useEffect(() => {
    if (!login) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const status = await onlineMusicService.checkLogin(provider, login.key);
        if (disposed) return;
        setLoginStatus(status);
        if (status === 'success') {
          playlistCache.current.clear();
          setLogin(null);
          await refreshAccounts();
          toast.success('账号已连接');
          return;
        }
        if (status === 'expired' || status === 'cancelled') return;
      } catch (err) {
        if (disposed) return;
        setLoginStatus('error');
        setError(errorMessage(err));
        return;
      }
      if (!disposed)
        timer = setTimeout(() => {
          void poll();
        }, 2500);
    };
    timer = setTimeout(() => {
      void poll();
    }, 1500);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [login, loginRetry, provider, refreshAccounts]);

  const connect = async (web = false) => {
    const id = ++loginRequest.current;
    setConnecting(true);
    setError('');
    try {
      const result = await onlineMusicService.login(provider, web);
      if (!alive.current || id !== loginRequest.current) {
        void onlineMusicService.cancelLogin(provider, result.key);
        return;
      }
      loginKey.current = result.key;
      setLogin(result);
      setLoginStatus('waiting');
    } catch (err) {
      if (alive.current) setError(errorMessage(err));
    } finally {
      if (alive.current) setConnecting(false);
    }
  };

  const cancelLogin = () => {
    loginRequest.current++;
    setLogin(null);
    setConnecting(false);
    if (loginKey.current)
      void onlineMusicService
        .cancelLogin(provider, loginKey.current)
        .catch((err) => toast.error(errorMessage(err)));
    loginKey.current = null;
  };

  const retryLogin = () => {
    setError('');
    setLoginStatus('checking');
    setLoginRetry((value) => value + 1);
  };

  const disconnect = async () => {
    try {
      cancelLogin();
      await onlineMusicService.disconnect(provider);
      request.current++;
      fetchingPage.current = false;
      playlistCache.current.clear();
      setLoading(false);
      setPrefetching(false);
      setPlaylists([]);
      setTracks([]);
      setHasMore(false);
      setListing({ kind: 'playlists' });
      await refreshAccounts();
      toast.success('已断开账号连接');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const play = async (
    index: number,
    queue: SongMetadata[] = songs,
    options?: { restartIfCurrent?: boolean },
  ) => {
    const track = queue[index]?.online;
    if (!track || playing) return;
    setPlaying(track.id);
    const id = request.current;
    try {
      if (listing.kind === 'playlist') {
        setPrefetching(true);
        const complete = await preparePlaylist(listing.playlist).all;
        if (!alive.current || id !== request.current) return;
        const selection = playlistQueueFromSelection(queue, index, complete);
        queue = selection.songs;
        index = selection.startIndex;
        setTracks(complete);
        setPrefetching(false);
      }
      if (!alive.current || id !== request.current) return;
      const song = queue[index];
      if (!song) return;
      await playSong({
        song,
        playlist: queue,
        options: { restartIfCurrent: true, ...options },
        index,
        context: {
          type: listing.kind === 'playlist' ? 'online_playlist' : 'online-music',
          name: listing.kind === 'playlist' ? listing.playlist.name : '在线搜索',
          id: listing.kind === 'playlist' ? `${provider}/${listing.playlist.id}` : provider,
        },
      });
    } catch (err) {
      if (alive.current && id === request.current) toast.error(errorMessage(err));
    } finally {
      if (alive.current && id === request.current) {
        setPlaying(null);
        setPrefetching(false);
      }
    }
  };

  const quickPlayPlaylist = async (targetPlaylist: OnlinePlaylist, shuffle = false) => {
    if (loading || playing) return;
    const id = ++request.current;
    setPlaying(targetPlaylist.id);
    try {
      const entry = preparePlaylist(targetPlaylist);
      const first = entry.complete ? entry.tracks : (await entry.first).items;
      if (!alive.current || id !== request.current) return;
      const items = await entry.all;
      if (!alive.current || id !== request.current) return;
      if (!items.length) {
        toast.error('歌单中暂无歌曲');
        return;
      }
      const selection = first.length
        ? playlistQueueFromSelection(first.map(onlineTrackMetadata), 0, items)
        : { songs: items.map(onlineTrackMetadata), startIndex: 0 };
      const context = {
        type: 'online_playlist',
        name: targetPlaylist.name,
        id: `${provider}/${targetPlaylist.id}`,
      };
      if (shuffle) {
        await shufflePlay({ songs: selection.songs, options: { restartIfCurrent: true }, context });
      } else {
        await playSong({
          song: selection.songs[selection.startIndex],
          playlist: selection.songs,
          index: selection.startIndex,
          options: { restartIfCurrent: true },
          context,
        });
      }
    } catch (err) {
      if (alive.current && id === request.current) toast.error(errorMessage(err));
    } finally {
      if (alive.current && id === request.current) setPlaying(null);
    }
  };

  const addPlaylistToQueue = async (playlist: OnlinePlaylist) => {
    if (loading || playing) return;
    setPlaying(playlist.id);
    try {
      const tracks = await preparePlaylist(playlist).all;
      if (!alive.current) return;
      if (!tracks.length) {
        toast.error('歌单中暂无歌曲');
        return;
      }
      useLibraryStore.getState().addMultipleToNext(tracks.map(onlineTrackMetadata), true);
      toast.success(`已加入 ${tracks.length} 首歌曲`);
    } catch (error) {
      if (alive.current) toast.error(errorMessage(error));
    } finally {
      if (alive.current) setPlaying(null);
    }
  };

  const songList = (
    <SongListView
      songs={songs}
      headerTopClassName="top-28"
      context="other"
      enableDelete={false}
      disableSort
      sortControl={{ value: { key: 'manual', order: 'asc' }, onChange: () => {} }}
      onPlay={(song, index, options, orderedSongs) => {
        if (song.path) void play(index, orderedSongs, options);
      }}
    />
  );

  const openPlaylist = (playlist: OnlinePlaylist, search = false) => {
    setPlaylistSearchOpen(search);
    setListing({ kind: 'playlist', playlist }, true);
  };
  const openCollection = () => {
    setListing({ kind: 'playlists' }, listing.kind !== 'playlists' || hasOnlineDetail);
    useNavigationStore.getState().reset();
    setPlaylistSearchOpen(false);
  };
  const openSearch = () => {
    setListing({ kind: 'search', query: '' }, listing.kind !== 'search' || hasOnlineDetail);
    useNavigationStore.getState().reset();
    setPlaylistSearchOpen(false);
    setQuery('');
  };
  const goBack = () => {
    useSelectionStore.getState().clearSelection();
    if (goBackOnlineDetail()) return;
    const destination = history.at(-1);
    if (!destination) return;
    setNavigation({ listing: destination.listing, history: history.slice(0, -1) });
    useNavigationStore.getState().restoreOverlays(destination.overlays);
  };

  // 提交过关键词后，搜索框上移并固定到顶部导航栏，替换“播放列表 / 搜索”导航
  const searchPinned = listing.kind === 'search' && !!listing.query;
  const searchTransition = reducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 420, damping: 38 };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;
    if (hasOnlineDetail) useNavigationStore.getState().reset();
    void load({ kind: 'search', query: value });
  };
  const renderSearchForm = (pinned: boolean) => (
    <motion.form
      layoutId={`${navigationId}-search`}
      transition={searchTransition}
      onSubmit={submitSearch}
      style={{ borderRadius: pinned ? 16 : 12 }}
      className={clsx(
        'flex w-full items-center overflow-hidden focus-within:ring-2 focus-within:ring-primary/30',
        pinned
          ? 'pointer-events-auto h-8 max-w-md border border-on-surface/5 bg-on-surface/6 px-3 backdrop-blur-xl'
          : 'mx-auto max-w-2xl bg-on-surface/5 px-4 py-3',
      )}
    >
      <motion.div
        layout="position"
        transition={searchTransition}
        className={clsx('flex min-w-0 flex-1 items-center', pinned ? 'gap-2' : 'gap-3')}
      >
        <IoSearch
          aria-hidden="true"
          className={clsx('shrink-0 text-on-surface-variant', pinned ? 'text-base' : 'text-xl')}
        />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="搜索在线音乐"
          placeholder="搜索歌曲、艺人或专辑"
          maxLength={150}
          className={clsx(
            'min-w-0 flex-1 bg-transparent text-on-surface outline-none placeholder:text-on-surface-variant/60',
            pinned ? 'text-[13px]' : 'text-base',
          )}
        />
        {query && (
          <button
            type="button"
            aria-label="清空搜索"
            onClick={() => setQuery('')}
            className="shrink-0 text-on-surface-variant"
          >
            <IoClose />
          </button>
        )}
        <button
          type="submit"
          disabled={!query.trim()}
          className={clsx(
            'shrink-0 font-medium text-primary disabled:opacity-30',
            pinned ? 'text-[13px]' : 'text-sm',
          )}
        >
          搜索
        </button>
      </motion.div>
    </motion.form>
  );

  const header = (
    <div
      className={clsx(
        'flex h-16 items-center justify-center px-4 sm:px-8 text-on-surface',
        headerHost ? 'pointer-events-auto relative' : 'sticky top-12 z-60 -mx-4 mb-4 sm:-mx-8',
      )}
    >
      <div
        aria-hidden="true"
        className={clsx(
          'pointer-events-none absolute inset-x-0 -top-12 bottom-0 border-b transition-opacity duration-200 motion-reduce:transition-none',
          isScrolled || overlayDepth > 0
            ? 'border-outline-variant/10 bg-surface/60 opacity-100 backdrop-blur-xl dark:bg-surface/35'
            : 'border-transparent opacity-0',
        )}
      />
      <AnimatePresence initial={false}>
        {canGoBack && (
          <motion.button
            key="online-back"
            type="button"
            aria-label="返回"
            title="返回"
            onClick={goBack}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, pointerEvents: 'none' }}
            transition={{ duration: reducedMotion ? 0 : 0.15 }}
            className="absolute left-2 grid size-9 place-items-center rounded-full text-xl text-primary transition-colors duration-150 hover:bg-primary/10 sm:left-6 motion-reduce:transition-none"
          >
            <IoChevronBack />
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {!searchPinned && (
          <motion.nav
            key="online-nav"
            aria-label="在线音乐导航"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12, pointerEvents: 'none' }}
            transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
            className="relative flex h-8 max-w-[calc(100%-52px)] items-center gap-0.5 rounded-full border border-on-surface/5 bg-on-surface/6 p-0.5 backdrop-blur-xl"
          >
            <button
              type="button"
              aria-label="播放列表"
              onClick={() => openCollection()}
              aria-current={listing.kind !== 'search' ? 'page' : undefined}
              className={clsx(
                'relative flex h-7 items-center gap-1.5 rounded-full px-5 text-[13px] font-semibold transition-colors motion-reduce:transition-none',
                listing.kind !== 'search' ? 'text-primary' : 'text-on-surface hover:bg-surface/50',
              )}
            >
              {listing.kind !== 'search' && (
                <motion.span
                  layoutId={`${navigationId}-active`}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-surface"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 450, damping: 38 }
                  }
                />
              )}
              <IoLibraryOutline aria-hidden="true" className="relative text-base" />
              <span className="relative">播放列表</span>
            </button>
            <button
              type="button"
              aria-label="搜索在线音乐"
              aria-current={listing.kind === 'search' ? 'page' : undefined}
              onClick={openSearch}
              className={clsx(
                'relative grid h-7 w-9 place-items-center rounded-full text-lg transition-colors motion-reduce:transition-none',
                listing.kind === 'search' ? 'text-primary' : 'text-on-surface hover:bg-surface/50',
              )}
            >
              {listing.kind === 'search' && (
                <motion.span
                  layoutId={`${navigationId}-active`}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-surface"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 450, damping: 38 }
                  }
                />
              )}
              <IoSearch className="relative" />
            </button>
          </motion.nav>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {searchPinned && (
          <motion.div
            key="online-search-pinned"
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
            className="pointer-events-none absolute inset-x-24 flex justify-center sm:inset-x-28"
          >
            {renderSearchForm(true)}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="absolute right-4 flex items-center gap-2.5 sm:right-8">
        {!hasOnlineDetail && listing.kind === 'playlist' && (
          <button
            type="button"
            aria-label="搜索此歌单中的歌曲"
            title="在歌单中搜索"
            aria-expanded={playlistSearchOpen}
            onClick={() => {
              setPlaylistSearchOpen((open) => !open);
              setPlaylistQuery('');
            }}
            className={clsx(circleButtonClass, playlistSearchOpen && 'bg-on-surface/12')}
          >
            <IoSearch />
          </button>
        )}
        {!hasOnlineDetail && listing.kind !== 'search' && (
          <button
            type="button"
            aria-label="刷新"
            title="刷新"
            disabled={loading || !connected}
            onClick={() => void load(listing, 1, true)}
            className={circleButtonClass}
          >
            <IoRefresh className={loading ? 'animate-spin' : undefined} />
          </button>
        )}
        <QualitySelector
          quality={quality}
          changingQuality={changingQuality}
          onChange={(value) => void changeDefaultQuality(value)}
        />
        <Popover className="relative">
          <PopoverButton
            aria-label="账号与音乐平台"
            className="grid size-8 place-items-center rounded-full text-primary transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary"
          >
            <MusicPlatformIcon provider={provider} className="size-7" />
          </PopoverButton>
          <PopoverPanel
            anchor="bottom end"
            transition
            className={clsx('w-72', dropdownPanelClassName)}
          >
            {({ close }) => (
              <>
                <MenuGlass />
                <p className="px-2 pt-1 text-xs font-medium text-on-surface-variant">音乐平台</p>
                <div className="my-2 space-y-1">
                  {musicProviders.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={provider === item.id}
                      onClick={() => {
                        if (provider !== item.id) onProviderChange(item.id, listing);
                        close();
                      }}
                      className={clsx(dropdownItemClassName, 'text-left')}
                    >
                      <span className="grid size-8 place-items-center rounded-lg bg-on-surface/5 text-xs font-semibold">
                        {item.abbreviation}
                      </span>
                      <span className="flex-1">
                        {item.name}
                        <span className="mt-0.5 block text-[11px] text-on-surface-variant">
                          {accounts.find((acc) => acc.provider === item.id && acc.connected)
                            ?.nickname ||
                            (accounts.some((acc) => acc.provider === item.id && acc.connected)
                              ? '已连接'
                              : '未登录')}
                        </span>
                      </span>
                      {provider === item.id && (
                        <IoCheckmark aria-hidden="true" className="text-lg" />
                      )}
                    </button>
                  ))}
                </div>
                <div className="border-t border-outline-variant/30 pt-2">
                  <p className="truncate px-2 py-1 text-xs text-on-surface-variant">
                    {account?.expired
                      ? '登录已过期，请重新登录'
                      : account?.connected
                        ? account.nickname || `用户 ${account.user_id}`
                        : `登录${providerMeta?.name}，查看个人歌单`}
                  </p>
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => {
                      close();
                      if (account?.connected) void disconnect();
                      else void connect();
                    }}
                    className={clsx(dropdownItemClassName, 'justify-start disabled:opacity-40')}
                  >
                    {account?.connected ? <IoLogOutOutline /> : <IoLogInOutline />}
                    {account?.connected
                      ? '退出当前账号'
                      : connecting
                        ? '连接中…'
                        : account?.expired
                          ? '重新登录'
                          : provider === 'qq'
                            ? '网页登录'
                            : '扫码登录'}
                  </button>
                  {provider === 'netease' && !account?.connected && (
                    <button
                      type="button"
                      disabled={connecting}
                      onClick={() => {
                        close();
                        void connect(true);
                      }}
                      className={clsx(dropdownItemClassName, 'disabled:opacity-40')}
                    >
                      官网授权登录
                    </button>
                  )}
                </div>
              </>
            )}
          </PopoverPanel>
        </Popover>
      </div>
    </div>
  );

  return (
    <div ref={pageRef} className="pb-20">
      {headerHost ? (
        <>
          <div aria-hidden="true" className="h-20" />
          {createPortal(header, headerHost)}
        </>
      ) : (
        header
      )}
      <div ref={topSentinelRef} aria-hidden="true" className="pointer-events-none h-px -mb-px" />
      {/* Login Overlay Modal */}
      <AnimatePresence>
        {login && (
          <Dialog static open onClose={cancelLogin} className="relative z-10000">
            <motion.div
              key="online-login"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.16 }}
              className="fixed inset-0 z-10000 flex items-center justify-center bg-black/50 backdrop-blur-md p-4"
            >
              <DialogPanel className="relative w-full max-w-sm rounded-3xl border border-black/10 dark:border-white/10 bg-surface dark:bg-surface-container-high p-7 shadow-2xl flex flex-col items-center text-center">
                <button
                  type="button"
                  onClick={cancelLogin}
                  className="absolute top-4 right-4 p-2 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-on-surface/5 transition-colors"
                  aria-label="关闭"
                >
                  <IoClose className="text-xl" />
                </button>

                <div className="size-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center text-2xl mb-3">
                  <IoQrCodeOutline />
                </div>
                <DialogTitle as="h3" className="text-lg font-bold text-on-surface">
                  {login.web ? '网页授权登录' : '扫码授权登录'}
                </DialogTitle>
                <p className="mt-1 text-xs text-on-surface-variant max-w-xs">
                  {login.web
                    ? '请在弹出的官方网页窗口中登录你的音乐账号完成授权'
                    : `使用${providerMeta?.name ?? '音乐平台'}手机客户端扫描二维码登录`}
                </p>

                {login.image && (
                  <div className="relative my-5 p-3 rounded-2xl bg-white shadow-md border border-black/5">
                    <img
                      src={login.image}
                      alt="扫码登录二维码"
                      className="size-48 rounded-xl object-contain"
                    />
                  </div>
                )}

                <div className="mb-5 text-xs font-medium text-on-surface-variant flex items-center gap-2">
                  {loginStatus === 'waiting' && (
                    <span className="size-2 rounded-full bg-amber-500 animate-pulse" />
                  )}
                  {loginStatus === 'confirm' && (
                    <span className="size-2 rounded-full bg-blue-500 animate-pulse" />
                  )}
                  {loginStatus === 'checking' && (
                    <span className="size-2 rounded-full bg-primary animate-pulse" />
                  )}
                  {loginStatus === 'error' && <span className="size-2 rounded-full bg-error" />}
                  <span>
                    {loginStatus === 'error'
                      ? error.includes('8821')
                        ? '平台安全限制，请使用官网窗口授权登录'
                        : '登录授权失败，请重试'
                      : loginStatus === 'checking'
                        ? '正在确认登录授权…'
                        : loginStatus === 'expired'
                          ? '二维码已失效，请重新生成'
                          : loginStatus === 'cancelled'
                            ? '登录窗口已关闭'
                            : loginStatus === 'confirm'
                              ? '手机已扫码，请在手机端点击确认登录'
                              : login.web
                                ? '等待网页端登录完成…'
                                : '等待扫描中，请勿关闭窗口'}
                  </span>
                </div>

                <div className="w-full flex flex-col gap-2">
                  {loginStatus === 'error' && error.includes('8821') && (
                    <button
                      type="button"
                      onClick={() => void connect(true)}
                      className="w-full py-2.5 rounded-full bg-primary text-on-primary text-xs font-semibold shadow-sm hover:scale-[1.01] transition-transform"
                    >
                      打开官网授权
                    </button>
                  )}
                  {loginStatus === 'error' && !error.includes('8821') && (
                    <button
                      type="button"
                      onClick={retryLogin}
                      className="w-full py-2.5 rounded-full bg-primary text-on-primary text-xs font-semibold shadow-sm hover:scale-[1.01] transition-transform"
                    >
                      重试登录确认
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={cancelLogin}
                    className="w-full py-2.5 rounded-full bg-on-surface/5 hover:bg-on-surface/10 text-xs font-medium text-on-surface transition-colors"
                  >
                    取消
                  </button>
                </div>
              </DialogPanel>
            </motion.div>
          </Dialog>
        )}
      </AnimatePresence>

      {/* Error Banner */}
      {error && (
        <div
          role="alert"
          className="mb-6 flex items-center justify-between gap-3 rounded-2xl bg-error-container/80 px-4 py-3 text-xs text-on-error-container backdrop-blur-sm"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              if (login && error.includes('8821')) void connect(true);
              else if (login && loginStatus === 'error') retryLogin();
              else void load(listing, 1, true);
            }}
            disabled={loading || connecting}
            className="shrink-0 font-semibold underline hover:opacity-80"
          >
            {login && error.includes('8821') ? '官网登录' : '重试'}
          </button>
        </div>
      )}

      <AnimatePresence initial={false} mode="wait">
        <motion.div
          key={
            listing.kind === 'playlist'
              ? `playlist-${listing.playlist.id}`
              : listing.kind === 'search'
                ? `search-${listing.query}`
                : listing.kind
          }
          {...pageMotion}
          initial={reducedMotion ? false : pageMotion.initial}
          exit={{
            ...pageMotion.exit,
            transition: reducedMotion ? { duration: 0 } : pageMotion.transition,
          }}
          transition={reducedMotion ? { duration: 0 } : pageMotion.transition}
        >
          {listing.kind === 'playlists' ? (
            <div className="space-y-10">
              {!account?.connected && (
                <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl bg-surface-container-high/40 px-6 text-center">
                  <IoCloudOutline aria-hidden="true" className="text-4xl text-primary/70" />
                  <h2 className="text-xl font-semibold text-on-surface">你的音乐，在这里继续</h2>
                  <p className="max-w-sm text-sm leading-6 text-on-surface-variant">
                    点击右上角头像连接音乐账号，查看自建和收藏歌单，也可以直接搜索歌曲。
                  </p>
                </div>
              )}
              <section>
                <h2 className="mb-4 text-center text-[17px] font-semibold text-on-surface">
                  我的歌单
                </h2>
                {!playlists.length && account?.connected && !loading && !error && (
                  <p className="py-12 text-center text-sm text-on-surface-variant">
                    账号中暂时没有可读取的歌单
                  </p>
                )}
                <OnlinePlaylistGrid
                  playlists={playlists}
                  provider={provider}
                  busy={loading || !!playing}
                  onOpen={openPlaylist}
                  onPlay={(playlist, shuffle) => {
                    void quickPlayPlaylist(playlist, shuffle);
                  }}
                  onAddToQueue={(playlist) => {
                    void addPlaylistToQueue(playlist);
                  }}
                />
              </section>
            </div>
          ) : listing.kind === 'playlist' ? (
            <section>
              <div className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-stretch sm:gap-7">
                <OnlineMusicCover
                  path={listing.playlist.cover}
                  provider={provider}
                  playlistId={listing.playlist.id}
                  className="aspect-square w-52 self-center rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.18)] ring-1 ring-black/5 sm:w-60 sm:self-auto lg:w-65 dark:ring-white/10"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex flex-1 flex-col justify-center pb-6 text-center sm:text-left">
                    <h2 className="wrap-break-word text-[22px] font-bold leading-tight text-on-surface">
                      {listing.playlist.name}
                    </h2>
                    <p className="mt-1 text-xs text-on-surface-variant">
                      {listing.playlist.owned ? '自建歌单' : '收藏歌单'} · {listing.playlist.count}{' '}
                      首歌曲
                    </p>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                    <button
                      type="button"
                      disabled={!tracks.length || !!playing || loading}
                      onClick={() => void play(0, tracks.map(onlineTrackMetadata))}
                      className="flex items-center gap-2 px-6 py-2.5 bg-primary base-theme:dark:bg-primary-container base-theme:dark:text-on-primary-container text-on-primary rounded-full hover:bg-primary/90 base-theme:dark:hover:bg-on-primary transition-all font-medium shadow-xs hover:shadow-sm active:scale-95 disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none"
                    >
                      <IoPlay className="text-2xl" />
                      {playing ? '正在加载…' : '播放'}
                    </button>
                    <button
                      type="button"
                      disabled={!tracks.length || !!playing || loading}
                      onClick={() => void quickPlayPlaylist(listing.playlist, true)}
                      className="flex items-center gap-2 btn-blur text-primary base-theme:bg-secondary-container base-theme:text-on-secondary-container base-theme:hover:bg-secondary-container/80 px-6 py-2.5 rounded-full font-medium transition-all hover:bg-surface-container-highest disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none"
                    >
                      <IoShuffle className="text-xl" />
                      随机播放
                    </button>
                  </div>
                </div>
              </div>
              <AnimatePresence initial={false}>
                {playlistSearchOpen && (
                  <motion.div
                    key="playlist-search"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.16 }}
                    className="overflow-hidden"
                  >
                    <div className="mb-4 flex items-center gap-3 rounded-xl bg-on-surface/5 px-4 py-3 focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary/30">
                      <IoSearch aria-hidden="true" className="text-xl text-on-surface-variant" />
                      <input
                        aria-label="在歌单中搜索"
                        placeholder="在此歌单中搜索歌曲、艺人或专辑"
                        value={playlistQuery}
                        onChange={(event) => {
                          setPlaylistQuery(event.target.value);
                          useSelectionStore.getState().clearSelection();
                        }}
                        className="min-w-0 flex-1 bg-transparent text-sm text-on-surface outline-none"
                      />
                      <button
                        type="button"
                        aria-label="关闭歌单搜索"
                        onClick={() => {
                          setPlaylistSearchOpen(false);
                          setPlaylistQuery('');
                        }}
                        className="text-on-surface-variant"
                      >
                        <IoClose />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              {prefetching && (
                <p aria-live="polite" className="mb-3 text-xs text-on-surface-variant">
                  {playing
                    ? '正在准备完整播放列表…'
                    : `已显示 ${tracks.length} 首，正在预取其余歌曲…`}
                </p>
              )}
              {playlistQuery && (
                <p aria-live="polite" className="mb-3 text-xs text-on-surface-variant">
                  找到 {songs.length} 首{prefetching ? '，正在读取其余歌曲…' : ''}
                </p>
              )}
              {!songs.length && !loading && !prefetching && !error && (
                <p className="py-12 text-center text-sm text-on-surface-variant">
                  {playlistQuery ? '歌单中没有匹配的歌曲' : '歌单中暂无歌曲'}
                </p>
              )}
              {songs.length > 0 && songList}
            </section>
          ) : (
            <section className="space-y-7">
              {!listing.query && renderSearchForm(false)}
              {listing.query ? (
                <OnlineSearchResults provider={provider} query={listing.query} />
              ) : null}
            </section>
          )}
        </motion.div>
      </AnimatePresence>
      {loading && (
        <p aria-live="polite" className="py-6 text-center text-sm text-on-surface-variant">
          正在加载…
        </p>
      )}

      {/* Load More Button */}
      {hasMore && (
        <div className="flex justify-center pt-6">
          <button
            type="button"
            disabled={loading}
            onClick={() => void load(listing, page + 1)}
            className="inline-flex items-center gap-2 px-6 py-2 rounded-full border border-black/10 dark:border-white/10 bg-surface-container-high hover:bg-surface-container-highest text-xs font-semibold text-on-surface transition-all disabled:opacity-40 select-none shadow-xs"
          >
            {loading && <IoRefresh className="animate-spin text-sm" />}
            <span>{loading ? '正在加载…' : '加载更多'}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function OnlineMusicPage() {
  const [startingListing, setStartingListing] = useState<Listing>(initialListing);
  const provider = useOnlineMusicSettings((state) => state.provider);
  const setProvider = useOnlineMusicSettings((state) => state.setProvider);
  const detailProvider = useNavigationStore((state) => {
    const view = state.activeOverlay;
    return view?.type.startsWith('online_') && isOnlineDetailTarget(view.data)
      ? view.data.provider
      : undefined;
  });
  useEffect(() => {
    if (detailProvider && detailProvider !== provider) setProvider(detailProvider);
  }, [detailProvider, provider, setProvider]);
  const [accounts, setAccounts] = useState<OnlineAccount[]>([]);
  const accountRequest = useRef(0);
  const reducedMotion = useReducedMotion();

  const refreshAccounts = useCallback(async () => {
    const request = ++accountRequest.current;
    const result = await onlineMusicService.accounts();
    if (request === accountRequest.current) setAccounts(result);
  }, []);

  useEffect(() => {
    const refresh = () => {
      void refreshAccounts().catch(console.error);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshAccounts]);

  useEffect(() => {
    let active = true;
    const request = ++accountRequest.current;
    void onlineMusicService
      .accounts()
      .then((accs) => {
        if (active && request === accountRequest.current) setAccounts(accs);
      })
      .catch((err) => toast.error(errorMessage(err)));
    return () => {
      active = false;
    };
  }, []);

  return (
    <PageContainer hideHeader className="text-on-surface">
      <AnimatePresence initial={false} mode="wait">
        <motion.div
          key={provider}
          {...pageMotion}
          initial={reducedMotion ? false : pageMotion.initial}
          exit={{
            ...pageMotion.exit,
            transition: reducedMotion ? { duration: 0 } : pageMotion.transition,
          }}
          transition={reducedMotion ? { duration: 0 } : pageMotion.transition}
        >
          <PlatformPanel
            provider={provider}
            startingListing={startingListing}
            accounts={accounts}
            account={accounts.find((account) => account.provider === provider)}
            onProviderChange={(value, listing) => {
              setStartingListing(listing.kind === 'search' ? listing : initialListing);
              useSelectionStore.getState().clearSelection();
              useNavigationStore.getState().reset();
              setProvider(value);
            }}
            refreshAccounts={refreshAccounts}
          />
        </motion.div>
      </AnimatePresence>
    </PageContainer>
  );
}
