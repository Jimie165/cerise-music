import { useTranslation } from 'react-i18next';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { IoMusicalNote } from 'react-icons/io5';

import PageContainer from '@/components/layout/PageContainer';
import { libraryService } from '@/services/libraryService';
import type { FavoritesDates, Playlist } from '@/types';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { updatePlaylistDetails } from '@/features/playlists/updatePlaylistDetails';
import EditPlaylistDialog from '@/features/playlists/dialogs/EditPlaylistDialog';
import PlaylistListActions from '@/features/playlists/list/PlaylistListActions';
import PlaylistSearchControl from '@/features/playlists/detail/PlaylistSearchControl';
import SortMenu from '@/components/common/SortMenu';
import PlaylistCardsGrid from '@/features/playlists/list/PlaylistCardsGrid';
import { useLoad } from '@/hooks/useLoad';

import { sortPlaylists } from '@/features/playlists/playlistSorting';
import type { PlaylistListItem, PlaylistSortKey } from '@/features/playlists/playlistSorting';
import { sortSongs, type SortOrder } from '@/utils/songSort';
import ToolbarGroup from '@/components/layout/ToolbarGroup';
import { isMac } from '@/utils/platform';
import clsx from 'clsx';
import { useListSearch } from '@/hooks/useListSearch';
import { ListSearchButton } from '@/components/layout/CompactNavigation';
import { useCompactNavigation } from '@/hooks/useCompactNavigation';

export default function PlaylistList({ isVisible }: { isVisible: boolean }) {
  const { t } = useTranslation();
  const userPlaylists = useLibraryStore((state) => state.userPlaylists);
  const playlists = useMemo(() => [...(userPlaylists?.values() ?? [])], [userPlaylists]);
  const [playlistCoverPaths, setPlaylistCoverPaths] = useState<Record<number, string[]>>({});
  const [loadedFavoritesCount, setFavoritesCount] = useState(0);
  const [favoritesDates, setFavoritesDates] = useState<FavoritesDates | null>(null);
  const loadedCoverPlaylistsRef = useRef<Playlist[] | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [suppressSearchTooltip, setSuppressSearchTooltip] = useState(false);
  const [sortKey, setSortKey] = useState<PlaylistSortKey>(() => {
    try {
      const saved = localStorage.getItem('playlist_sort_key');
      if (
        saved === 'name' ||
        saved === 'created_at' ||
        saved === 'last_played_at' ||
        saved === 'updated_at'
      ) {
        return saved;
      }
    } catch (error) {
      console.warn('Failed to read playlist sort key', error);
    }
    return 'type';
  });
  const [sortOrder, setSortOrder] = useState<SortOrder>(() => {
    try {
      return localStorage.getItem('playlist_sort_order') === 'desc' ? 'desc' : 'asc';
    } catch (error) {
      console.warn('Failed to read playlist sort order', error);
      return 'asc';
    }
  });
  const [playlistDialog, setPlaylistDialog] = useState<{
    isOpen: boolean;
    mode: 'create' | 'edit';
    playlist: Playlist | null;
  }>({
    isOpen: false,
    mode: 'create',
    playlist: null,
  });

  const openPlaylistDetail = useNavigationStore((state) => state.openPlaylistDetail);
  const addMultipleToNext = useLibraryStore((state) => state.addMultipleToNext);
  const libraryVersion = useLibraryStore((state) => (isVisible ? state.libraryVersion : 0));
  const currentFavoritesCount = useLibraryStore((state) =>
    state.favoritesLoaded ? state.favoriteSet.size : null,
  );
  const favoritesCount = currentFavoritesCount ?? loadedFavoritesCount;
  const playlistVersion = useLibraryStore((state) => (isVisible ? state.playlistVersion : 0));
  const favoritesVersion = useLibraryStore((state) => (isVisible ? state.favoritesVersion : 0));
  const favoritesLastPlayed = useLibraryStore(
    (state) => state.recentHistory.find((item) => item.id === 'playlist:favorites')?.lastPlayed,
  );
  const triggerLibraryUpdate = useLibraryStore((state) => state.triggerLibraryUpdate);
  const setShuffleState = usePlayerStore((s) => s.setShuffleState);
  const { playList, shufflePlay } = usePlaybackActions();

  const dataVersion = `${libraryVersion}:${playlistVersion}:${favoritesVersion}:${favoritesLastPlayed}`;
  // Each part loads on its own, so one failing leaves the others shown and is retried alone.
  const dataKey = isVisible ? dataVersion : null;
  useLoad(
    dataKey,
    () => libraryService.getFavorites(),
    (favorites) => setFavoritesCount(favorites.length),
    { defer: true },
  );
  useLoad(dataKey, () => libraryService.getFavoritesDates(), setFavoritesDates, { defer: true });

  useEffect(() => {
    try {
      localStorage.setItem('playlist_sort_key', sortKey);
      localStorage.setItem('playlist_sort_order', sortOrder);
    } catch (error) {
      console.warn('Failed to persist playlist sort key', error);
    }
  }, [sortKey, sortOrder]);

  // Filter & Sort
  const filteredPlaylists = useMemo<PlaylistListItem[]>(() => {
    // Construct Favorites Pseudo-Playlist
    const favoritesItem: PlaylistListItem = {
      id: 'favorites',
      name: t('common.favoriteSongs'),
      description: null,
      cover_path: null,
      created_at: favoritesDates?.created_at ?? '',
      updated_at: favoritesDates?.updated_at ?? '',
      last_played_at: favoritesDates?.last_played_at ?? null,
      song_count: favoritesCount,
    };

    const query = searchQuery.toLowerCase();
    const list = [favoritesItem, ...playlists].filter(
      (playlist) =>
        playlist.name.toLowerCase().includes(query) ||
        (playlist.id === 'favorites' && 'favorites'.includes(query)),
    );
    return sortPlaylists(list, sortKey, sortOrder);
  }, [playlists, searchQuery, sortKey, sortOrder, favoritesCount, favoritesDates, t]);

  // Removal of handleDelete since we use hook's global confirm now

  const handleCreate = async (name: string, _description?: string, coverPath?: string) => {
    const newPl = await libraryService.createPlaylist(name);
    if (_description) {
      await libraryService.updatePlaylistInfo(newPl.id, name, _description);
    }
    if (coverPath) {
      await libraryService.updatePlaylistCover(newPl.id, coverPath);
    }
    triggerLibraryUpdate();
  };

  // 完整歌曲只在播放或加入队列时按需查询，不再为卡片常驻缓存。
  const loadPlaylistSongs = useCallback(async (playlistId: number) => {
    try {
      const songs = await libraryService.getPlaylistSongs(playlistId);
      const settings = useLibraryStore.getState().getPlaylistSettings(playlistId.toString());
      return sortSongs(songs, settings.sortKey, settings.sortOrder);
    } catch (error) {
      console.warn(`Failed to load playlist songs for ${playlistId}`, error);
      return [];
    }
  }, []);

  const loadFavoriteSongs = useCallback(async () => {
    const settings = useLibraryStore.getState().getPlaylistSettings('favorites');
    const songs = await libraryService.getFavorites(
      settings.sortKey === 'manual' ? settings.sortOrder : 'asc',
    );
    return settings.sortKey === 'manual'
      ? songs
      : sortSongs(songs, settings.sortKey, settings.sortOrder);
  }, []);

  // 卡片只查询并保存最多四条封面路径。
  useEffect(() => {
    if (!isVisible || loadedCoverPlaylistsRef.current === playlists) return;
    let cancelled = false;
    const loadCoverPaths = async () => {
      const entries = await Promise.all(
        playlists.map(
          async (playlist) =>
            [
              playlist.id,
              await libraryService.getPlaylistCoverPaths(
                playlist.id,
                useLibraryStore.getState().getPlaylistSettings(playlist.id.toString()),
              ),
            ] as const,
        ),
      );
      if (!cancelled) {
        setPlaylistCoverPaths(Object.fromEntries(entries));
        loadedCoverPlaylistsRef.current = playlists;
      }
    };
    void loadCoverPaths().catch((error) => {
      if (!cancelled) console.warn('Failed to load playlist cover paths', error);
    });
    return () => {
      cancelled = true;
    };
  }, [isVisible, playlists]);
  // 播放播放列表
  const handlePlayPlaylist = async (pl: Playlist, shuffle = false) => {
    const songs = await loadPlaylistSongs(pl.id);
    if (songs.length === 0) return;
    const recentItem = {
      id: `playlist:${pl.id}`,
      type: 'playlist' as const,
      title: pl.name,
      description: '',
      songCount: songs.length,
      cover: null,
      cover_path: pl.cover_path || null,
      path: songs[0]?.path || '',
      lastPlayed: Date.now(),
      isLibraryItem: true,
    };

    if (shuffle) {
      await shufflePlay({
        songs,
        options: { recentItem },
        context: {
          type: 'playlist_detail',
          name: pl.name,
          id: pl.id.toString(),
        },
      });
    } else {
      setShuffleState(false);
      await playList({
        songs,
        startIndex: 0,
        options: { restartIfCurrent: true, recentItem },
        context: {
          type: 'playlist_detail',
          name: pl.name,
          id: pl.id.toString(),
        },
      });
    }

    // 更新最近播放时间
    void libraryService
      .markPlaylistAsPlayed(pl.id)
      .then(() => triggerLibraryUpdate())
      .catch(console.error);
  };

  // 添加到播放队列
  const handleAddToQueue = async (pl: Playlist) => {
    const songs = await loadPlaylistSongs(pl.id);
    addMultipleToNext(songs, true);
  };

  // 播放喜爱歌曲
  const handlePlayFavorites = async (shuffle = false) => {
    try {
      const songs = await loadFavoriteSongs();
      if (songs.length === 0) return;
      const recentItem = {
        id: `playlist:favorites`,
        type: 'playlist' as const,
        title: t('common.favoriteSongs'),
        description: '',
        songCount: songs.length,
        cover: null,
        cover_path: null,
        path: songs[0]?.path || '',
        lastPlayed: Date.now(),
        isLibraryItem: true,
      };

      if (shuffle) {
        await shufflePlay({
          songs,
          options: { recentItem },
          context: {
            type: 'playlist_detail',
            name: t('common.favoriteSongs'),
            id: 'favorites',
          },
        });
      } else {
        setShuffleState(false);
        await playList({
          songs,
          startIndex: 0,
          options: { restartIfCurrent: true, recentItem },
          context: {
            type: 'playlist_detail',
            name: t('common.favoriteSongs'),
            id: 'favorites',
          },
        });
      }
    } catch (error) {
      console.error('Failed to play favorites:', error);
    }
  };

  const handleAddFavorites = async (target: 'queue' | 'playlist') => {
    try {
      const songs = await loadFavoriteSongs();
      if (!songs.length) return;
      if (target === 'playlist')
        useAddToPlaylistStore.getState().open(songs, { fromPlaylist: true });
      else addMultipleToNext(songs, true);
    } catch (error) {
      console.error('Failed to add favorites:', error);
    }
  };

  const handleUpdatePlaylist = async (
    name: string,
    description: string | undefined,
    coverPath: string | undefined,
  ) => {
    const target = playlistDialog.playlist;
    if (!target) return;
    await updatePlaylistDetails(target, name, description, coverPath);
  };

  const contentRef = useRef<HTMLDivElement>(null);
  const compact = useCompactNavigation();
  const searching = useListSearch({
    active: isVisible,
    contentRef,
    isOpen: isSearchOpen,
    setIsOpen: setIsSearchOpen,
    query: searchQuery,
    setQuery: setSearchQuery,
    placeholder: t('playlists.search'),
  });
  const search = compact ? (
    <ListSearchButton label={t('playlists.search')} onClick={() => setIsSearchOpen(true)} />
  ) : (
    <PlaylistSearchControl
      isSearchOpen={isSearchOpen}
      setIsSearchOpen={setIsSearchOpen}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      suppressTooltip={suppressSearchTooltip}
      setSuppressTooltip={setSuppressSearchTooltip}
      placeholder={t('playlists.search')}
    />
  );
  const sortMenu = (
    <SortMenu
      circleSize={isMac ? 'size-7' : undefined}
      value={sortKey}
      onChange={(key) => {
        setSortKey(key);
        setSortOrder(key === 'type' || key === 'name' ? 'asc' : 'desc');
      }}
      order={{ value: sortOrder, onChange: setSortOrder }}
      options={[
        { value: 'name', label: t('common.name') },
        { value: 'created_at', label: t('playlists.dateAdded') },
        { value: 'last_played_at', label: t('playlists.lastPlayed') },
        { value: 'updated_at', label: t('playlists.dateUpdated') },
        { value: 'type', label: t('playlists.type'), directional: false },
      ]}
    />
  );

  return (
    <PageContainer
      title={t('common.playlists')}
      compactHeader
      className="library-inset"
      actions={
        !searching && (
          <>
            <ToolbarGroup>
              <PlaylistListActions
                setIsCreateOpen={(open) => {
                  if (open) setPlaylistDialog({ isOpen: true, mode: 'create', playlist: null });
                }}
              />
            </ToolbarGroup>
            {isMac && (
              <>
                <ToolbarGroup>{search}</ToolbarGroup>
                <ToolbarGroup>{sortMenu}</ToolbarGroup>
              </>
            )}
          </>
        )
      }
    >
      {/* confirm dialog removed, handled by useSongOperations globally */}

      <EditPlaylistDialog
        mode={playlistDialog.mode}
        isOpen={playlistDialog.isOpen}
        onClose={() => setPlaylistDialog((prev) => ({ ...prev, isOpen: false }))}
        onConfirm={playlistDialog.mode === 'create' ? handleCreate : handleUpdatePlaylist}
        initialName={playlistDialog.playlist?.name || ''}
        initialDescription={playlistDialog.playlist?.description || ''}
        initialCover={playlistDialog.playlist?.cover_path || undefined}
      />

      {/* Toolbar */}
      <div
        ref={contentRef}
        className={clsx(
          'flex items-center justify-between gap-3',
          isMac ? 'mb-4' : 'mb-5 h-14 pb-2',
        )}
      >
        <div className="min-w-0 truncate text-sm font-medium text-on-surface-variant">
          {t('playlists.count', { count: filteredPlaylists.length })}
        </div>
        {!isMac && (
          <div className="flex shrink-0 items-center gap-2">
            {search}
            {sortMenu}
          </div>
        )}
      </div>

      <PlaylistCardsGrid
        filteredPlaylists={filteredPlaylists}
        favoritesCount={favoritesCount}
        onOpenPlaylist={openPlaylistDetail}
        handlePlayFavorites={(shuffle) => {
          void handlePlayFavorites(shuffle).catch(console.error);
        }}
        handleAddFavorites={handleAddFavorites}
        handlePlayPlaylist={handlePlayPlaylist}
        handleAddToQueue={handleAddToQueue}
        setEditPlaylist={(pl) => setPlaylistDialog({ isOpen: true, mode: 'edit', playlist: pl })}
        playlistCoverPaths={playlistCoverPaths}
      />

      {filteredPlaylists.length === 0 && !searchQuery && (
        <div className="flex flex-col items-center justify-center py-20 text-neutral-400">
          <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mb-4">
            <IoMusicalNote className="text-3xl" />
          </div>
          <p className="text-base font-medium">{t('playlists.empty')}</p>
        </div>
      )}
    </PageContainer>
  );
}
