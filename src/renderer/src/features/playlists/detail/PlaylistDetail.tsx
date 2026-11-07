import SharedCover from '@/components/common/SharedCover';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useIsPresent } from 'framer-motion';
import { IoPlay, IoShuffle, IoPencil, IoRefresh } from 'react-icons/io5';
import favoritesCover from '@/assets/favorites-cover.svg';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import CustomTooltip from '@/components/common/CustomTooltip';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { ContentBackground } from '@/components/layout/ContentSurface';
import { useThemeStore } from '@/store/useThemeStore';
import { useContentArtworkTheme } from '@/hooks/useContentArtworkTheme';
import { useNavigationStore } from '@/store/useNavigationStore';

import SortableSongList from '@/features/playlists/songlist/SortableSongList';
import type { SortKey, SortOrder } from '@/utils/songSort';
import { sortSongs } from '@/utils/songSort';
import EditPlaylistDialog from '@/features/playlists/dialogs/EditPlaylistDialog';
import CoverImage from '@/components/common/CoverImage';
import PlaylistCoverCollage from '@/components/common/PlaylistCoverCollage';
import PlaylistSearchControl from '@/features/playlists/detail/PlaylistSearchControl';
import SortMenu from '@/components/common/SortMenu';
import { runPlaylistDataRefresh } from '@/features/playlists/playlistDataRefresh';

import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { RecentItem, SongMetadata, Playlist } from '@/types';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';

interface PlaylistDetailProps {
  id: number | 'favorites';
  name: string;
  isVisible: boolean;
  onClose?: () => void;
  transitionSource?: CoverTransitionSource;
}

function formatUpdatedAt(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const updatedDay = new Date(date);
  updatedDay.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - updatedDay.getTime()) / 86_400_000);
  if (days === 0) return '今日更新';
  if (days === 1) return '昨天更新';
  if (days > 1 && days < 7)
    return `${'周日 周一 周二 周三 周四 周五 周六'.split(' ')[date.getDay()]}更新`;
  return null;
}

// Playing the whole playlist records the playlist itself, as the playlist grid does.
function playlistRecentItem(
  id: number | 'favorites',
  name: string,
  coverPath: string | null | undefined,
  songs: SongMetadata[],
): RecentItem {
  return {
    id: `playlist:${id}`,
    type: 'playlist',
    title: name,
    description: `${songs.length} 首歌曲`,
    cover: null,
    cover_path: coverPath || null,
    path: songs[0]?.path || '',
    lastPlayed: Date.now(),
    isLibraryItem: true,
  };
}

/**
 * Songs last loaded per playlist. A revisited playlist renders them at once (then refreshes), so
 * its restored scroll position is not first shown at the top of an empty list.
 */
const songsCache = new Map<number | 'favorites', SongMetadata[]>();

export default function PlaylistDetail({
  id,
  name: initialName,
  transitionSource,
  isVisible,
}: PlaylistDetailProps) {
  useEffect(() => {
    window.dispatchEvent(new Event('cerise:history-roots'));
    return () => {
      window.dispatchEvent(new Event('cerise:history-roots'));
    };
  }, []);
  const isPresent = useIsPresent();
  const entered = useNavigationStore((state) => state.playlistDetailEntered);
  const [songs, setSongs] = useState<SongMetadata[]>(() => songsCache.get(id) ?? []);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [playlistInfo, setPlaylistInfo] = useState<Playlist | null>(null);
  const [favoritesUpdatedAt, setFavoritesUpdatedAt] = useState<string | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [dataRefreshVersion, setDataRefreshVersion] = useState(0);
  const initialLoadRef = useRef(!songsCache.has(id));

  // Sort State - Load initial state from store if available, else default
  const getPlaylistSettings = useLibraryStore((state) => state.getPlaylistSettings);
  const setPlaylistSettings = useLibraryStore((state) => state.setPlaylistSettings);
  const savedSettings = getPlaylistSettings(id.toString());

  const [sortKey, setLocalSortKey] = useState<SortKey>(savedSettings.sortKey);
  const [sortOrder, setLocalSortOrder] = useState<SortOrder>(savedSettings.sortOrder);

  // Sync state changes to store
  const updateSortKey = (key: SortKey) => {
    setLocalSortKey(key);
    setPlaylistSettings(id.toString(), { sortKey: key, sortOrder });
  };

  const updateSortOrder = (order: SortOrder) => {
    setLocalSortOrder(order);
    setPlaylistSettings(id.toString(), { sortKey, sortOrder: order });
  };

  // Reload settings and reset state when ID changes
  useEffect(() => {
    const settings = getPlaylistSettings(id.toString());
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 切换歌单 ID 时同步排序偏好并重置列表状态
    setLocalSortKey(settings.sortKey);
    setLocalSortOrder(settings.sortOrder);

    // When switching playlists, show what was last loaded for it, or a fresh loader
    setSongs(songsCache.get(id) ?? []);
    initialLoadRef.current = !songsCache.has(id);
  }, [id, getPlaylistSettings]);

  // Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  // 当用户通过点击 × 关闭搜索时，短暂抑制 Tooltip 显示，直到鼠标移出搜索按钮区域
  const [suppressTooltip, setSuppressTooltip] = useState(false);

  // Store Actions
  // Store Actions
  const triggerLibraryUpdate = useLibraryStore((state) => state.triggerLibraryUpdate);
  const triggerPlaylistUpdate = useLibraryStore((state) => state.triggerPlaylistUpdate);
  const favoriteSet = useLibraryStore((state) => state.favoriteSet);
  const favoritesLoaded = useLibraryStore((state) => isVisible && state.favoritesLoaded);
  const updateRecentItemCover = useLibraryStore((state) => state.updateRecentItemCover);
  const playlistVersion = useLibraryStore((state) => (isVisible ? state.playlistVersion : 0));
  const favoritesLibraryVersion = useLibraryStore((state) =>
    isVisible && id === 'favorites' ? state.libraryVersion : 0,
  );
  const favoritesVersion = useLibraryStore((state) =>
    isVisible && id === 'favorites' ? state.favoritesVersion : 0,
  );
  const loadedDataVersionRef = useRef<string | null>(null);
  const { playSong, playList, shufflePlay } = usePlaybackActions();

  // Scroll Detection for Sticky Header (reusable)

  // Load Data

  // Load Data
  const loadData = useCallback(
    async (isCurrent: () => boolean) => {
      if (initialLoadRef.current) {
        setLoading(true);
      }
      try {
        // 1. Load Songs
        let list: SongMetadata[] = [];
        if (id === 'favorites') {
          const [favorites, dates] = await Promise.all([
            libraryService.getFavorites(sortKey === 'manual' ? sortOrder : 'asc'),
            libraryService.getFavoritesDates(),
          ]);
          if (!isCurrent()) return false;
          list = favorites;
          setFavoritesUpdatedAt(dates.updated_at);
        } else {
          list = await libraryService.getPlaylistSongs(id);
        }
        if (!isCurrent()) return false;
        songsCache.set(id, list);
        setSongs(list);

        // 2. Load Playlist Info (for description, cover updates)
        if (id !== 'favorites') {
          const playlists = await libraryService.getPlaylists();
          if (!isCurrent()) return false;
          const pl = playlists.find((p) => p.id === id);
          if (pl) setPlaylistInfo(pl);
        }
        return true;
      } catch (error) {
        console.error(error);
        return false;
      } finally {
        if (isCurrent()) {
          setLoading(false);
          initialLoadRef.current = false;
        }
      }
    },
    [id, sortKey, sortOrder],
  );

  const dataVersion = `${id}:${sortKey}:${sortOrder}:${playlistVersion}:${id === 'favorites' ? `${favoritesLibraryVersion}:${favoritesVersion}` : ''}:${dataRefreshVersion}`;
  useEffect(() => {
    let cancelled = false;
    void runPlaylistDataRefresh({
      isVisible,
      loadedVersion: loadedDataVersionRef.current,
      currentVersion: dataVersion,
      isCurrent: () => !cancelled,
      load: () => loadData(() => !cancelled),
    }).then((result) => {
      if (result?.data) loadedDataVersionRef.current = result.version;
    });
    return () => {
      cancelled = true;
    };
  }, [dataVersion, isVisible, loadData]);

  const incompleteOnlineSongs = useMemo(
    () => [
      ...new Map(
        songs
          .filter(
            (song) =>
              song.online &&
              (!song.title?.trim() ||
                !song.artist?.trim() ||
                !song.album?.trim() ||
                !(song.duration > 0) ||
                !song.cover_path),
          )
          .map((song) => [song.path, song]),
      ).values(),
    ],
    [songs],
  );

  // Actions
  const handleRefreshOnlineSongs = async () => {
    if (refreshing) return;
    const tracks = incompleteOnlineSongs;
    refreshFailedOnlineCovers();
    if (!tracks.length) {
      toast.success('歌曲信息已完整');
      return;
    }
    setRefreshing(true);
    const notification = toast.loading(`正在补全 ${tracks.length} 首歌曲的信息…`);
    let completed = 0;
    const failures: string[] = [];
    try {
      for (let index = 0; index < tracks.length; index += 3) {
        const results = await Promise.allSettled(
          tracks.slice(index, index + 3).map(async (song) => {
            const updated = await libraryService.refreshOnlineSong(song);
            useLibraryStore.getState().updateSongInQueues(updated);
          }),
        );
        for (const result of results) {
          if (result.status === 'fulfilled') completed++;
          else {
            console.error('Failed to refresh online song', result.reason);
            failures.push(
              result.reason instanceof Error ? result.reason.message : String(result.reason),
            );
          }
        }
      }
      triggerLibraryUpdate();
      triggerPlaylistUpdate();
      if (failures.length)
        toast.error(`已刷新 ${completed} 首，${failures.length} 首失败：${failures[0]}`, {
          id: notification,
        });
      else toast.success(`已刷新 ${completed} 首歌曲`, { id: notification });
    } finally {
      setRefreshing(false);
    }
  };

  const buildRecentForSong = (song: SongMetadata): RecentItem => ({
    id: song.path || '',
    type: 'file',
    title: song.title,
    description: song.artist,
    cover: null,
    cover_path: song.cover_path || null,
    path: song.path || '',
    lastPlayed: Date.now(),
    artist: song.artist,
    album: song.album,
    isLibraryItem: true,
  });

  const handlePlaySong = async (
    song: SongMetadata,
    index: number,
    options?: { restartIfCurrent?: boolean },
  ) => {
    await playSong({
      song,
      index,
      playlist: filteredSongs,
      options: {
        ...options,
        buildRecentItem: buildRecentForSong,
      },
      context: {
        type: 'playlist_detail',
        name: displayName,
        id: id.toString(),
      },
    });
  };

  const handlePlayAll = async () => {
    if (songs.length > 0) {
      await playList({
        songs,
        startIndex: 0,
        options: {
          restartIfCurrent: true,
          recentItem: playlistRecentItem(id, displayName, coverPath, songs),
        },
        context: {
          type: 'playlist_detail',
          name: displayName,
          id: id.toString(),
        },
      });
      // Track playlist play time
      if (id !== 'favorites' && typeof id === 'number') {
        void libraryService
          .markPlaylistAsPlayed(id)
          .then(triggerPlaylistUpdate)
          .catch(console.error);
      }
    }
  };

  const handleShuffle = async () => {
    if (songs.length > 0) {
      await shufflePlay({
        songs,
        options: {
          recentItem: playlistRecentItem(id, displayName, coverPath, songs),
        },
        context: {
          type: 'playlist_detail',
          name: displayName,
          id: id.toString(),
        },
      });

      // Track playlist play time
      if (id !== 'favorites' && typeof id === 'number') {
        void libraryService
          .markPlaylistAsPlayed(id)
          .then(triggerPlaylistUpdate)
          .catch(console.error);
      }
    }
  };

  // Modification Actions
  // Modification Actions
  const handleReorder = async (newOrder: SongMetadata[]) => {
    const previousSongs = songs;
    const storedOrder = sortOrder === 'desc' ? [...newOrder].reverse() : newOrder;
    setSongs(storedOrder);
    if (id !== 'favorites') {
      try {
        const songIds = storedOrder.map((s) => s.unique_id!);
        await libraryService.reorderPlaylistSongs(id, songIds);
        triggerLibraryUpdate();
        triggerPlaylistUpdate();
      } catch (error) {
        setSongs(previousSongs);
        console.error('Failed to reorder playlist songs:', error);
        toast.error('保存歌曲顺序失败，请重试');
      }
    }
  };

  const handleUpdateInfo = async (
    name: string,
    description: string | undefined,
    coverPath: string | undefined,
  ) => {
    if (id !== 'favorites') {
      await libraryService.updatePlaylistInfo(id, name, description);

      if (coverPath !== playlistInfo?.cover_path) {
        await libraryService.updatePlaylistCover(id, coverPath || '');
        updateRecentItemCover(`playlist:${id}`, coverPath || null);
      }
      triggerLibraryUpdate();
      setDataRefreshVersion((version) => version + 1);
    }
  };

  const totalDuration = songs.reduce((acc, curr) => acc + curr.duration, 0);
  const formatTotalDuration = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0) return `${h} 小时 ${m} 分钟`;
    return `${m} 分钟`;
  };

  const isFavorites = id === 'favorites';

  // Sort & Filter Songs
  const sortedSongs = useMemo(() => {
    let listToProcess = songs;

    if (isFavorites) {
      // 收藏缓存未就绪时，先信任后端返回的 is_favorite，避免页面被空集合误过滤
      if (favoritesLoaded) {
        listToProcess = listToProcess.filter((s) => s.id && favoriteSet.has(s.id));
      } else {
        listToProcess = listToProcess.filter((s) => s.is_favorite !== false);
      }

      // 对于喜爱歌曲的"播放列表顺序"，后端已经返回了正确的顺序，不需要前端再排序
      if (sortKey === 'manual') {
        return listToProcess;
      }
    }
    return sortSongs(listToProcess, sortKey, sortOrder);
  }, [songs, sortKey, sortOrder, isFavorites, favoriteSet, favoritesLoaded]);

  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- 保持既有手动 useMemo 依赖边界，避免改变列表过滤的引用稳定性
  const filteredSongs = useMemo(() => {
    if (!searchQuery) return sortedSongs;
    const query = searchQuery.toLowerCase();
    return sortedSongs.filter(
      (s: SongMetadata) =>
        (s.title && s.title.toLowerCase().includes(query)) ||
        (s.artist && s.artist.toLowerCase().includes(query)) ||
        (s.album && s.album.toLowerCase().includes(query)),
    );
  }, [sortedSongs, searchQuery]);

  const displayName = isFavorites ? '喜爱歌曲' : playlistInfo?.name || initialName;
  const updatedAt = isFavorites ? favoritesUpdatedAt : playlistInfo?.updated_at;
  const updatedLabel = updatedAt ? formatUpdatedAt(updatedAt) : null;
  const displayDesc = isFavorites ? undefined : playlistInfo?.description;
  const artworkBackgroundEnabled = useThemeStore((state) => state.artworkBackgroundEnabled);
  const coverPath = isFavorites ? undefined : playlistInfo?.cover_path;
  const isActive = useNavigationStore(
    (state) =>
      !state.hasOverlay &&
      state.currentPage === 'playlists' &&
      state.activePlaylistDetail?.id === id,
  );
  useContentArtworkTheme(sortedSongs[0]?.cover_path, isActive);

  return (
    <div data-history-root className="w-full min-h-full relative isolate">
      <DetailScrollHeader />

      <EditPlaylistDialog
        isOpen={isEditOpen}
        onClose={() => setIsEditOpen(false)}
        onConfirm={handleUpdateInfo}
        initialName={displayName}
        initialDescription={displayDesc || ''}
        initialCover={coverPath || undefined}
      />

      {!artworkBackgroundEnabled && (
        <ContentBackground>
          <div className="absolute inset-0 z-0 select-none pointer-events-none overflow-hidden bg-neutral-100 dark:bg-surface-container-low">
            {coverPath ? (
              <CoverImage
                src={coverPath}
                className="w-full h-full object-cover blur-[100px] opacity-40 dark:opacity-20 scale-110"
              />
            ) : sortedSongs.length > 0 && !isFavorites ? (
              <PlaylistCoverCollage
                songs={sortedSongs}
                className="w-full h-full object-cover blur-[100px] opacity-40 dark:opacity-20 scale-110"
              />
            ) : (
              <div
                className={clsx(
                  'w-full h-full bg-linear-to-br opacity-30',
                  isFavorites ? 'from-red-500 to-pink-600' : 'from-primary/20 to-secondary/20',
                )}
              />
            )}
            {/* Gradient Scrim for Readability - Optimized gradient for smoother transition */}
            <div className="absolute inset-0 bg-linear-to-b from-transparent via-surface/50 to-surface dark:via-surface-container/60 dark:to-surface-container" />
          </div>
        </ContentBackground>
      )}

      {/* Header Section */}
      <div className="relative w-full z-20 -mt-10">
        <div className="absolute top-12 right-6 z-50 flex items-center gap-1">
          {incompleteOnlineSongs.length > 0 && (
            <CustomTooltip text="补全歌曲信息" placement="bottom">
              <button
                type="button"
                aria-label="补全歌曲信息"
                disabled={loading || refreshing}
                onClick={() => void handleRefreshOnlineSongs()}
                className="grid size-8 place-items-center rounded-full text-on-surface-variant hover:bg-menu-hover hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40"
              >
                <IoRefresh className={clsx('text-[18px]', refreshing && 'animate-spin')} />
              </button>
            </CustomTooltip>
          )}
          {isSearchOpen && (
            <span
              className="mr-2 whitespace-nowrap text-sm tabular-nums text-on-surface-variant"
              aria-live="polite"
            >
              {filteredSongs.length} 首歌曲
            </span>
          )}
          <PlaylistSearchControl
            isSearchOpen={isSearchOpen}
            setIsSearchOpen={setIsSearchOpen}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            suppressTooltip={suppressTooltip}
            setSuppressTooltip={setSuppressTooltip}
          />

          <SortMenu
            value={sortKey}
            onChange={updateSortKey}
            order={{ value: sortOrder, onChange: updateSortOrder }}
            options={[
              { value: 'manual', label: '播放列表顺序' },
              { value: 'title', label: '标题' },
              { value: 'album', label: '专辑' },
              { value: 'artist', label: '艺人' },
              { value: 'duration', label: '时长' },
            ]}
          />
        </div>

        <div className="page-content-inset relative z-10 py-7 pt-24 md:pt-16 flex flex-col md:flex-row gap-5 md:gap-7 items-center md:items-stretch">
          {/* Cover Art */}
          <div className="shrink-0 group relative">
            <SharedCover
              source={transitionSource}
              className={clsx(
                'w-[270px] h-[270px] rounded-[10px] shadow-[0_10px_20px_rgba(0,0,0,0.2)] ring-1 ring-black/[0.08] dark:ring-white/[0.08] flex items-center justify-center overflow-hidden',
                'bg-surface-container',
              )}
            >
              {isFavorites ? (
                <img
                  src={favoritesCover}
                  alt=""
                  loading="eager"
                  decoding="sync"
                  className="w-full h-full object-cover"
                />
              ) : loading ? null : coverPath ? (
                <CoverImage src={coverPath} className="w-full h-full object-cover" />
              ) : (
                <PlaylistCoverCollage songs={sortedSongs} className="w-full h-full" />
              )}
            </SharedCover>

            {/* Edit Button Overlay */}
            {!isFavorites && entered && isPresent && isActive && (
              <div className="cover-reveal absolute inset-0 flex items-center justify-center rounded-[10px] [--cover-reveal-dim:rgb(51_51_51/0.35)] group-hover:[--cover-reveal:1]">
                <CustomTooltip text="编辑信息" placement="top">
                  <button
                    onClick={() => setIsEditOpen(true)}
                    className="p-3 rounded-full opacity-(--cover-reveal) bg-[#787880]/60 backdrop-blur-xl backdrop-saturate-180 text-white hover:bg-[#8e8e95]/70 transition-[background-color,scale] hover:scale-105"
                  >
                    <IoPencil className="text-xl" />
                  </button>
                </CustomTooltip>
              </div>
            )}
          </div>

          {/* Metadata */}
          <div className="flex-1 min-w-0 md:min-h-[270px] flex flex-col gap-4 md:gap-0 md:justify-between text-center md:text-left items-center md:items-start">
            <div className="flex flex-1 flex-col justify-center items-center md:items-start">
              <h1 className="text-[22px] leading-[26px] md:text-[26px] md:leading-[30px] font-bold tracking-[-0.015em] text-on-surface text-balance">
                {displayName}
              </h1>

              {updatedAt && updatedLabel ? (
                <time
                  dateTime={updatedAt}
                  title={new Date(updatedAt).toLocaleString('zh-CN')}
                  className="mt-1.5 text-[13px] leading-[18px] font-semibold text-on-surface-variant"
                >
                  {updatedLabel}
                </time>
              ) : null}

              {displayDesc && (
                <p className="mt-2.5 text-[13px] leading-[1.45] text-on-surface-variant max-w-xl line-clamp-2">
                  {displayDesc}
                </p>
              )}
            </div>

            {/* Actions */}
            <div className="flex items-center gap-2.5 md:pt-4">
              <button
                onClick={() => {
                  void handlePlayAll().catch(console.error);
                }}
                className="flex items-center justify-center gap-1.5 h-9 min-w-[116px] px-5 bg-primary hover:opacity-90 text-on-primary rounded-full transition-all text-[14px] font-semibold active:scale-97"
              >
                <IoPlay className="text-[18px]" />
                播放
              </button>
              <button
                onClick={() => {
                  void handleShuffle().catch(console.error);
                }}
                className="flex items-center justify-center gap-1.5 h-9 min-w-[116px] px-4 whitespace-nowrap bg-primary hover:opacity-90 text-on-primary rounded-full transition-all text-[14px] font-semibold active:scale-97"
              >
                <IoShuffle className="text-[16px]" />
                随机播放
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div className="flex h-64 items-center justify-center text-on-surface-variant">
          <div className="animate-spin rounded-full size-7 border-2 border-on-surface/15 border-t-primary"></div>
        </div>
      ) : (
        <div className="page-content-inset relative z-10">
          <SortableSongList
            songs={filteredSongs}
            onPlay={(song, index, options) => {
              void handlePlaySong(song, index, options).catch(console.error);
            }}
            onReorder={(newOrder) => {
              void handleReorder(newOrder).catch(console.error);
            }}
            disableReorder={id === 'favorites' || !!searchQuery}
            sortKey={sortKey}
            sortOrder={sortOrder}
            playlistId={typeof id === 'number' ? id : undefined}
            context={id === 'favorites' ? 'library' : 'playlist'}
          />
          <footer className="mt-6 pt-2 text-[13px] leading-[18px] text-on-surface-variant">
            <p>
              {sortedSongs.length} 首歌曲、{formatTotalDuration(totalDuration)}
            </p>
          </footer>
        </div>
      )}
    </div>
  );
}
