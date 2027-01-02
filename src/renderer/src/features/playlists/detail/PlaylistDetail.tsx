import { useTranslation } from 'react-i18next';
import i18n from '@/i18n/index';
import SharedCover from '@/components/common/SharedCover';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useState, useEffect, useRef, useMemo } from 'react';
import { useIsPresent } from 'framer-motion';
import favoritesCover from '@/assets/favorites-cover.svg';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import CustomTooltip from '@/components/common/CustomTooltip';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { ContentBackground } from '@/components/layout/ContentSurface';
import { useThemeStore } from '@/store/useThemeStore';
import DetailHeader, {
  DetailPlayButtons,
  DetailToolbar,
  detailCoverClassName,
  detailToolbarClearance,
} from '@/components/common/DetailHeader';
import { useContentArtworkTheme } from '@/hooks/useContentArtworkTheme';

import SortableSongList from '@/features/playlists/songlist/SortableSongList';
import type { SortKey, SortOrder } from '@/utils/songSort';
import { sortSongs } from '@/utils/songSort';
import { updatePlaylistDetails } from '@/features/playlists/updatePlaylistDetails';
import EditPlaylistDialog from '@/features/playlists/dialogs/EditPlaylistDialog';
import CoverImage from '@/components/common/CoverImage';
import PlaylistCoverCollage from '@/components/common/PlaylistCoverCollage';
import PlaylistSearchControl from '@/features/playlists/detail/PlaylistSearchControl';
import SortMenu from '@/components/common/SortMenu';
import { useLoad } from '@/hooks/useLoad';

import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { onlinePlaylistSource } from '@/features/playlists/playlistSorting';
import { CollectionMenu } from '@/features/online-music/LibraryActions';
import { loadOnlinePlaylistTracks } from '@/features/online-music/onlinePlaylistCache';
import {
  onlineTrackMetadata,
  resolvePlaylistDetails,
} from '@/features/online-music/onlineMusicService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { getCurrentPlaylistDetail, useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { RecentItem, SongMetadata } from '@/types';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';
import { errorMessage } from '@/utils/errorMessage';
import { formatTotalDuration } from '@/utils/time';
import ToolbarGroup from '@/components/layout/ToolbarGroup';
import { isMac } from '@/utils/platform';
import { useListSearch } from '@/hooks/useListSearch';
import { ListSearchButton } from '@/components/layout/CompactNavigation';
import { useCompactNavigation } from '@/hooks/useCompactNavigation';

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
  if (days === 0) return i18n.t('playlists.updatedToday');
  if (days === 1) return i18n.t('playlists.updatedYesterday');
  if (days > 1 && days < 7)
    return i18n.t('playlists.updatedOn', {
      day: date.toLocaleDateString(i18n.language, { weekday: 'short' }),
    });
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
    description: '',
    songCount: songs.length,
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
  const { t } = useTranslation();
  useEffect(() => {
    window.dispatchEvent(new Event('cerise:history-roots'));
    return () => {
      window.dispatchEvent(new Event('cerise:history-roots'));
    };
  }, []);
  const isPresent = useIsPresent();
  const isActive = isVisible && isPresent;
  const [songs, setSongs] = useState<SongMetadata[]>(() => songsCache.get(id) ?? []);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const playlistInfo = useLibraryStore((state) =>
    id === 'favorites' ? undefined : state.userPlaylists?.get(id),
  );
  const online = onlinePlaylistSource(playlistInfo?.source);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const editable = !!playlistInfo && !online;
  const [favoritesUpdatedAt, setFavoritesUpdatedAt] = useState<string | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);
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
  const playlistVersion = useLibraryStore((state) => (isVisible ? state.playlistVersion : 0));
  const favoritesLibraryVersion = useLibraryStore((state) =>
    isVisible && id === 'favorites' ? state.libraryVersion : 0,
  );
  const favoritesVersion = useLibraryStore((state) =>
    isVisible && id === 'favorites' ? state.favoritesVersion : 0,
  );
  const { playSong, playList, shufflePlay } = usePlaybackActions();

  // Scroll Detection for Sticky Header (reusable)

  // Load Data

  // Load Data
  const endInitialLoad = (): void => {
    setLoading(false);
    initialLoadRef.current = false;
  };
  const metadataVersion = `${id}:${playlistVersion}:${id === 'favorites' ? `${favoritesLibraryVersion}:${favoritesVersion}` : ''}`;
  const metadataKey = isVisible ? metadataVersion : null;
  const dataVersion = `${metadataVersion}:${sortKey}:${sortOrder}`;
  const dataKey = isVisible ? dataVersion : null;
  useLoad(
    dataKey,
    async () => {
      if (initialLoadRef.current) setLoading(true);
      return id === 'favorites'
        ? libraryService.getFavorites(sortKey === 'manual' ? sortOrder : 'asc')
        : libraryService.getPlaylistSongs(id);
    },
    (list) => {
      songsCache.set(id, list);
      setSongs(list);
      endInitialLoad();
    },
    { onError: endInitialLoad },
  );
  // Supplementary metadata must not block songs or discard a successful song load.
  useLoad(
    id === 'favorites' ? metadataKey : null,
    () => libraryService.getFavoritesDates(),
    (dates) => setFavoritesUpdatedAt(dates.updated_at),
  );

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
  const syncPlaylist = async () => {
    if (!online || id === 'favorites' || refreshing) return;
    setRefreshing(true);
    refreshFailedOnlineCovers();
    const notification = toast.loading(t('playlists.syncing'));
    try {
      const entry = loadOnlinePlaylistTracks(online.provider, { id: online.id, count: 0 }, true);
      const tracks = await entry.all;
      if (!tracks.length) {
        toast.error(t('playlists.emptySync'), { id: notification });
        return;
      }
      const details = await resolvePlaylistDetails(
        online.provider,
        online.id,
        (await entry.first).playlist,
      );
      const registered = await Promise.all(
        tracks.map((track) => libraryService.ensureSong(onlineTrackMetadata(track))),
      );
      await libraryService.syncPlaylist(
        id,
        online.source,
        registered.map((song) => song.id!),
        details,
      );
      const library = useLibraryStore.getState();
      library.updateRecentItemSongCount('playlist:' + id, tracks.length, details);
      library.updateRecentItemSongCount(
        `online-playlist://${online.provider}/${encodeURIComponent(online.id)}`,
        tracks.length,
        details,
      );
      if (getCurrentPlaylistDetail(useNavigationStore.getState())?.id === id)
        useSelectionStore.getState().clearSelection();
      triggerPlaylistUpdate();
      toast.success(t('playlists.synced'), { id: notification });
    } catch (error) {
      toast.error(errorMessage(error, 'loadPlaylist'), { id: notification });
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshOnlineSongs = async () => {
    if (refreshing) return;
    const tracks = incompleteOnlineSongs;
    refreshFailedOnlineCovers();
    if (!tracks.length) {
      toast.success(t('playlists.infoComplete'));
      return;
    }
    setRefreshing(true);
    const notification = toast.loading(t('playlists.completingInfo', { count: tracks.length }));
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
            failures.push(errorMessage(result.reason));
          }
        }
      }
      triggerLibraryUpdate();
      triggerPlaylistUpdate();
      if (failures.length)
        toast.error(
          t('playlists.infoPartlyUpdated', {
            completed,
            count: failures.length,
            reason: failures[0],
          }),
          {
            id: notification,
          },
        );
      else toast.success(t('playlists.infoUpdated', { count: completed }), { id: notification });
    } finally {
      setRefreshing(false);
    }
  };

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
        toast.error(t('errors.saveOrder'));
      }
    }
  };

  const handleUpdateInfo = async (
    name: string,
    description: string | undefined,
    coverPath: string | undefined,
  ) => {
    if (editable) await updatePlaylistDetails(playlistInfo, name, description, coverPath);
  };

  const totalDuration = songs.reduce((acc, curr) => acc + curr.duration, 0);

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

  const displayName = isFavorites ? t('common.favoriteSongs') : playlistInfo?.name || initialName;
  const updatedAt = isFavorites ? favoritesUpdatedAt : playlistInfo?.updated_at;
  const updatedLabel = updatedAt ? formatUpdatedAt(updatedAt) : null;
  const displayDesc = isFavorites ? undefined : playlistInfo?.description;
  const artworkBackgroundEnabled = useThemeStore((state) => state.artworkBackgroundEnabled);
  const coverPath = isFavorites ? undefined : playlistInfo?.cover_path;

  const handlePlaySong = async (
    song: SongMetadata,
    index: number,
    options?: { restartIfCurrent?: boolean },
  ) => {
    await playSong({
      song,
      index,
      playlist: filteredSongs,
      options,
      context: {
        type: 'playlist_detail',
        name: displayName,
        id: id.toString(),
      },
    });
  };

  const handlePlayAll = async () => {
    if (filteredSongs.length > 0) {
      await playList({
        songs: filteredSongs,
        startIndex: 0,
        options: {
          restartIfCurrent: true,
          recentItem: playlistRecentItem(id, displayName, coverPath, sortedSongs),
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
    if (filteredSongs.length > 0) {
      await shufflePlay({
        songs: filteredSongs,
        options: {
          recentItem: playlistRecentItem(id, displayName, coverPath, sortedSongs),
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
  const playlistInfoReady = !!playlistInfo;
  useContentArtworkTheme(sortedSongs[0]?.cover_path, isActive);

  const contentRef = useRef<HTMLDivElement>(null);
  const compact = useCompactNavigation();
  const searching = useListSearch({
    active: isActive,
    contentRef,
    isOpen: isSearchOpen,
    setIsOpen: setIsSearchOpen,
    query: searchQuery,
    setQuery: setSearchQuery,
    placeholder: t('playlists.findIn'),
  });
  const search = compact ? (
    <ListSearchButton label={t('playlists.findIn')} onClick={() => setIsSearchOpen(true)} />
  ) : (
    <PlaylistSearchControl
      circle={!isMac}
      isSearchOpen={isSearchOpen}
      setIsSearchOpen={setIsSearchOpen}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      suppressTooltip={suppressTooltip}
      setSuppressTooltip={setSuppressTooltip}
      resultCount={filteredSongs.length}
    />
  );
  const sortMenu = (
    <SortMenu
      circleSize="size-8"
      value={sortKey}
      onChange={updateSortKey}
      order={{ value: sortOrder, onChange: updateSortOrder }}
      options={[
        { value: 'manual', label: t('playlists.playlistOrder') },
        { value: 'title', label: t('properties.title') },
        { value: 'album', label: t('properties.album') },
        { value: 'artist', label: t('properties.artist') },
        { value: 'duration', label: t('properties.duration') },
      ]}
    />
  );

  return (
    <div ref={contentRef} data-history-root className="w-full min-h-full relative isolate">
      {!searching && (
        <DetailToolbar>
          <ToolbarGroup>{search}</ToolbarGroup>
          {isMac ? (
            <ToolbarGroup>{sortMenu}</ToolbarGroup>
          ) : (
            <>
              {/* An open search takes the whole row of a narrow page. */}
              <div
                className={clsx(
                  'ml-1 w-8 shrink-0 transition-all duration-300 ease-[cubic-bezier(0.2,0,0,1)]',
                  isSearchOpen &&
                    '@max-[720px]:invisible @max-[720px]:ml-0 @max-[720px]:w-0 @max-[720px]:opacity-0',
                )}
              >
                {sortMenu}
              </div>
            </>
          )}
        </DetailToolbar>
      )}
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
            ) : playlistInfoReady && sortedSongs.length > 0 && !isFavorites ? (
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
      <div className="page-content-inset relative z-20">
        {searching ? (
          <DetailPlayButtons
            disabled={!filteredSongs.length}
            onPlay={() => void handlePlayAll().catch(console.error)}
            onShuffle={() => void handleShuffle().catch(console.error)}
          />
        ) : (
          <DetailHeader
            className={isMac ? undefined : detailToolbarClearance}
            cover={
              <SharedCover source={transitionSource} className={detailCoverClassName}>
                {isFavorites ? (
                  <img
                    src={favoritesCover}
                    alt=""
                    loading="eager"
                    decoding="sync"
                    className="w-full h-full object-cover"
                  />
                ) : !playlistInfoReady ? null : coverPath ? (
                  <CoverImage src={coverPath} className="w-full h-full object-cover" />
                ) : loading ? null : (
                  <PlaylistCoverCollage songs={sortedSongs} className="w-full h-full" />
                )}
              </SharedCover>
            }
            title={displayName}
            metadata={
              (online || updatedLabel) && (
                <>
                  {online && (
                    <span>
                      {t(`providers.${online.provider}`)} · {t('playlists.readOnly')}
                    </span>
                  )}
                  {updatedAt && updatedLabel ? (
                    <CustomTooltip text={new Date(updatedAt).toLocaleString(i18n.language)}>
                      <time dateTime={updatedAt}>{updatedLabel}</time>
                    </CustomTooltip>
                  ) : null}
                </>
              )
            }
            description={displayDesc}
            menu={
              (playlistInfo || isFavorites) && (
                <CollectionMenu
                  type="playlist"
                  songs={sortedSongs}
                  context={{ type: 'playlist_detail', name: displayName, id: String(id) }}
                  savedPlaylist={playlistInfo}
                  onEdit={editable ? () => setIsEditOpen(true) : undefined}
                  refresh={
                    (online ? onlineEnabled : incompleteOnlineSongs.length > 0)
                      ? {
                          label: t(online ? 'playlists.sync' : 'playlists.completeInfo'),
                          disabled: loading || refreshing,
                          onClick: () =>
                            void (online ? syncPlaylist() : handleRefreshOnlineSongs()),
                        }
                      : undefined
                  }
                  onPlay={() => void handlePlayAll().catch(console.error)}
                  onShuffle={() => void handleShuffle().catch(console.error)}
                  onDeleted={() => {
                    const navigation = useNavigationStore.getState();
                    if (getCurrentPlaylistDetail(navigation)?.id !== id) return;
                    if (navigation.activeOverlay?.type === 'playlist_detail') navigation.pop();
                    else navigation.closePlaylistDetail();
                  }}
                />
              )
            }
            onPlay={() => {
              void handlePlayAll().catch(console.error);
            }}
            onShuffle={() => {
              void handleShuffle().catch(console.error);
            }}
          />
        )}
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
            disableReorder={!editable || !!searchQuery}
            sortKey={sortKey}
            sortOrder={sortOrder}
            playlistId={typeof id === 'number' ? id : undefined}
            context={id === 'favorites' ? 'library' : 'playlist'}
          />
          <footer className="mt-6 pt-2 text-[13px] leading-4.5 text-on-surface-variant">
            <p>
              {t('common.songsAndDuration', {
                count: sortedSongs.length,
                duration: formatTotalDuration(totalDuration),
              })}
            </p>
          </footer>
        </div>
      )}
    </div>
  );
}
