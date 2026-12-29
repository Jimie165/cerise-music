import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { IoMusicalNote } from 'react-icons/io5';
import { useSelectionStore } from '@/store/useSelectionStore';
import { getMusicItemId } from '@/utils/musicItemUtils';

import PageContainer from '@/components/layout/PageContainer';
import { libraryService } from '@/services/libraryService';
import type { FavoritesDates, Playlist } from '@/types';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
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
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    playlist: Playlist;
  } | null>(null);
  const [favoritesContextMenu, setFavoritesContextMenu] = useState<{ x: number; y: number } | null>(
    null,
  );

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
  const {
    isSelectionMode,
    selectedIds,
    toggleSelection,
    toggleSelectionMode,
    selectAllRequested,
    setSelectAllRequested,
    selectAll,
    setSelectableIds,
  } = useSelectionStore(
    useShallow((state) => ({
      isSelectionMode: state.isSelectionMode,
      selectedIds: state.selectedIds,
      toggleSelection: state.toggleSelection,
      toggleSelectionMode: state.toggleSelectionMode,
      selectAllRequested: state.selectAllRequested,
      setSelectAllRequested: state.setSelectAllRequested,
      selectAll: state.selectAll,
      setSelectableIds: state.setSelectableIds,
    })),
  );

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

  // Handle Select All Request
  useEffect(() => {
    if (selectAllRequested && isSelectionMode) {
      const items = filteredPlaylists
        .map((pl) => ({
          id: getMusicItemId(pl),
          data: pl,
        }))
        .filter((i) => i.id !== '');
      selectAll(items, 'playlist');
      setSelectAllRequested(false);
    }
  }, [selectAllRequested, isSelectionMode, filteredPlaylists, selectAll, setSelectAllRequested]);

  useEffect(() => {
    if (!isSelectionMode) return;
    setSelectableIds(filteredPlaylists.map((pl) => getMusicItemId(pl)).filter((id) => id !== ''));
  }, [isSelectionMode, filteredPlaylists, setSelectableIds]);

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

  return (
    <PageContainer
      title={t('common.playlists')}
      compactHeader
      className="library-inset"
      actions={
        <PlaylistListActions
          setIsCreateOpen={(open) => {
            if (open) setPlaylistDialog({ isOpen: true, mode: 'create', playlist: null });
          }}
        />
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
      <div className="mb-5 flex h-14 items-center justify-between gap-3 pb-2">
        <div className="min-w-0 truncate text-sm font-medium text-on-surface-variant">
          {t('playlists.count', { count: filteredPlaylists.length })}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <PlaylistSearchControl
            isSearchOpen={isSearchOpen}
            setIsSearchOpen={setIsSearchOpen}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            suppressTooltip={suppressSearchTooltip}
            setSuppressTooltip={setSuppressSearchTooltip}
            placeholder={t('playlists.search')}
          />
          <SortMenu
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
        </div>
      </div>

      <PlaylistCardsGrid
        filteredPlaylists={filteredPlaylists}
        favoritesCount={favoritesCount}
        isSelectionMode={isSelectionMode}
        selectedIds={selectedIds}
        toggleSelection={toggleSelection}
        toggleSelectionMode={toggleSelectionMode}
        onOpenPlaylist={openPlaylistDetail}
        handlePlayFavorites={(shuffle) => {
          void handlePlayFavorites(shuffle).catch(console.error);
        }}
        handleAddFavorites={handleAddFavorites}
        handlePlayPlaylist={handlePlayPlaylist}
        handleAddToQueue={handleAddToQueue}
        setEditPlaylist={(pl) => setPlaylistDialog({ isOpen: true, mode: 'edit', playlist: pl })}
        setContextMenu={setContextMenu}
        setFavoritesContextMenu={setFavoritesContextMenu}
        playlistCoverPaths={playlistCoverPaths}
      />

      {/* Context Menu */}
      {contextMenu && (
        <SmartCursorContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          item={contextMenu.playlist}
          context="playlist_list"
          onClose={() => setContextMenu(null)}
          // Several selected playlists have no editor and shuffle together.
          {...(!(selectedIds.size > 1 && selectedIds.has(getMusicItemId(contextMenu.playlist))) && {
            onEdit: () =>
              setPlaylistDialog({ isOpen: true, mode: 'edit', playlist: contextMenu.playlist }),
            onShuffle: () => {
              void handlePlayPlaylist(contextMenu.playlist, true).catch(console.error);
            },
          })}
        />
      )}

      {/* Favorites Context Menu */}
      {favoritesContextMenu && (
        <SmartCursorContextMenu
          x={favoritesContextMenu.x}
          y={favoritesContextMenu.y}
          item={
            {
              id: 'playlist:favorites',
              type: 'playlist',
              name: t('common.favoriteSongs'),
              title: t('common.favoriteSongs'),
            } as unknown as Playlist
          }
          context="playlist_list"
          onClose={() => setFavoritesContextMenu(null)}
          onShuffle={() => {
            void handlePlayFavorites(true).catch(console.error);
          }}
        />
      )}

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
