import { useTranslation } from 'react-i18next';
import { toast } from 'react-hot-toast';
import { useMemo, useCallback } from 'react';
import type { ElementType, ReactNode } from 'react';
import { addSongsToLibrary } from '@/features/online-music/addSongsToLibrary';
import {
  isPersonalizedActive,
  useOnlineMusicSettings,
} from '@/features/online-music/useOnlineMusicSettings';
import { onlinePlaylistSource } from '@/features/playlists/playlistSorting';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useDialogStore } from '@/store/useDialogStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { getCurrentPlaylistDetail, useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import {
  resolveSongsFromItems,
  getMusicItemType,
  isOnlineArtistItem,
} from '@/utils/musicItemUtils';
import type { MusicItem } from '@/utils/musicItemUtils';
import { getRecentOnlineArtist } from '@/utils/recentCollections';
import { artistNameKey } from '@/features/library/utils/grouping';
import type { FavoriteArtist, RecentItem, SongMetadata } from '@/types';
import type { QueueContext } from '@/utils/historyContext';
import {
  handleDeleteFromLibraryAction,
  handleDeleteOrRemoveAction,
} from '@/hooks/menu/menuActions';
import { filterMenuGroupsByContext } from '@/hooks/menu/useMultiSelectMenuItems';
import { buildSongMenuGroups } from '@/hooks/menu/songMenuFactory';
import { playRecentOnlineArtist } from '@/features/online-music/playRecentOnlineArtist';
import {
  handlePropertiesAction,
  handleShowAlbumAction,
  handleShowArtistAction,
} from '@/hooks/menu/songInfoActions';
import { errorMessage } from '@/utils/errorMessage';

export type MusicMenuContext =
  | 'library'
  | 'playlist'
  | 'folder'
  | 'recent'
  | 'album_detail'
  | 'artist_detail'
  | 'playlist_list'
  | 'queue'
  | 'other';

export interface MenuItemData {
  id: string;
  label: string;
  icon: ElementType;
  onClick: () => void;
  variant?: 'default' | 'danger';
  suffix?: ReactNode;
  disabled?: boolean;
  keepOpen?: boolean;
  checked?: boolean;
}

function hasLibraryIdentity(item: MusicItem) {
  const record = item as unknown as Record<string, unknown>;
  return typeof record.id === 'number' || record.isLibraryItem === true;
}

/** Whether deleting the item takes anything out of the library, once its songs are all saved. */
function isDeletable(item: MusicItem) {
  if (isOnlineArtistItem(item)) return false;
  if (!['song', 'file'].includes(getMusicItemType(item))) return true;
  return hasLibraryIdentity(item) || ('online' in item && Boolean(item.online));
}

function toFavoriteArtist(item: MusicItem): FavoriteArtist {
  const online = isOnlineArtistItem(item) && getRecentOnlineArtist(item as RecentItem);
  if (online) return { ...online, cover: (item as RecentItem).cover_path ?? null };
  return {
    name: 'title' in item ? item.title : item.name,
    provider: null,
    id: null,
    cover: null,
  };
}

interface UseSongOperationsOptions {
  items: MusicItem[];
  context: MusicMenuContext;
  playlistId?: number;
  onPlay?: () => void;
  onShuffle?: () => void;
  onAddToQueue?: () => void;
  onDelete?: () => void;
  onDeleted?: () => void;
  onEdit?: () => void;
  onSelect?: () => void;
  onShowProperties?: () => void;
  onNavigate?: () => void;
  hideSelect?: boolean;
  selectText?: string;
  isSelected?: boolean;
}

export function useSongOperations(options: UseSongOperationsOptions) {
  const { t } = useTranslation();
  const {
    items,
    context,
    playlistId,
    onSelect,
    hideSelect = false,
    selectText = t('common.select'),
    isSelected = false,
    onPlay,
    onShuffle,
    onAddToQueue,
    onDelete,
    onDeleted,
    onEdit,
    onShowProperties,
    onNavigate,
  } = options;

  const isFavorite = useLibraryStore((state) => state.isFavorite);
  const canAddToLibrary = useLibraryStore((s) =>
    items.some(
      (item) => 'online' in item && item.online && item.path && !s.onlineLibraryIds.has(item.path),
    ),
  );
  const triggerLibraryUpdate = useLibraryStore((state) => state.triggerLibraryUpdate);
  const triggerPlaylistUpdate = useLibraryStore((state) => state.triggerPlaylistUpdate);
  const removeFromRecent = useLibraryStore((state) => state.removeFromRecent);
  const toggleFavorite = useLibraryStore((state) => state.toggleFavorite);
  const { playSong, playList, shufflePlay } = usePlaybackActions();
  const setShuffleState = usePlayerStore((s) => s.setShuffleState);
  const isShuffling = usePlayerStore((s) => s.isShuffling);
  const openAddToPlaylist = useAddToPlaylistStore((state) => state.open);
  const openDeleteConfirm = useDialogStore((state) => state.openDeleteConfirm);
  const openProperties = useDialogStore((state) => state.openProperties);
  const openEditSong = useDialogStore((state) => state.openEditSong);
  const push = useNavigationStore((state) => state.push);
  const clearSelection = useSelectionStore((state) => state.clearSelection);
  const playlistSource = useCallback((): QueueContext | undefined => {
    if (context !== 'playlist' || playlistId === undefined) return undefined;
    const detail = getCurrentPlaylistDetail(useNavigationStore.getState());
    return {
      type: 'playlist_detail',
      id: String(playlistId),
      name: detail?.id === playlistId ? detail.name : t('common.playlist'),
    };
  }, [context, playlistId, t]);

  const count = items.length;
  const isSingle = count === 1;
  const firstItem = items[0];
  const firstType = getMusicItemType(firstItem);
  const recentCollection =
    isSingle && firstItem && 'lastPlayed' in firstItem && firstItem.type !== 'file'
      ? firstItem
      : undefined;
  const recentOnlineArtist =
    recentCollection && isOnlineArtistItem(recentCollection) ? recentCollection : undefined;

  const personalized = useOnlineMusicSettings(isPersonalizedActive);
  const isAllDisliked = useLibraryStore((state) => {
    // Library songs (including recent-playback entries) and online tracks can be marked; a loose
    // local file cannot.
    const pathOf = (item: MusicItem) => (item as { path?: unknown }).path;
    const markable = (item: MusicItem) =>
      typeof pathOf(item) === 'string' && (hasLibraryIdentity(item) || 'online' in item);
    if (items.length === 0 || !items.every(markable)) return undefined;
    const marked = items.every((item) => state.dislikedPaths.has(pathOf(item) as string));
    // Without personalized recommendations a new mark has no visible effect, but can be undone.
    return marked || personalized ? marked : undefined;
  });
  const favoriteArtistName =
    isSingle && firstType === 'artist' ? toFavoriteArtist(firstItem).name : undefined;
  const isAllFavorited = useLibraryStore((state) =>
    favoriteArtistName !== undefined
      ? state.favoriteArtists.has(artistNameKey(favoriteArtistName))
      : items.length > 0 && items.every((item) => state.isFavorite(item as SongMetadata)),
  );

  const handlePlay = useCallback(async () => {
    if (onPlay) {
      onPlay();
      return;
    }
    if (recentOnlineArtist) {
      await playRecentOnlineArtist(recentOnlineArtist);
      return;
    }

    const songs = await resolveSongsFromItems(items);
    if (songs.length === 0) return;

    if (isShuffling) setShuffleState(false);

    if (isSingle && (firstType === 'file' || firstType === 'song')) {
      await playSong({
        song: songs[0],
        index: 0,
        playlist: songs,
        options: { restartIfCurrent: true, disableShuffle: true },
        context: playlistSource(),
      });
      return;
    }
    await playList({
      songs,
      options: { recentItem: recentCollection && { ...recentCollection, lastPlayed: Date.now() } },
      context: playlistSource(),
    });
  }, [
    items,
    onPlay,
    playSong,
    playList,
    isShuffling,
    setShuffleState,
    playlistSource,
    isSingle,
    firstType,
    recentCollection,
    recentOnlineArtist,
  ]);

  const handleShufflePlay = useCallback(async () => {
    if (onShuffle) {
      onShuffle();
      return;
    }
    if (recentOnlineArtist) {
      await playRecentOnlineArtist(recentOnlineArtist, true);
      return;
    }
    const songs = await resolveSongsFromItems(items);
    if (songs.length === 0) return;

    await shufflePlay({
      songs,
      options: { recentItem: recentCollection && { ...recentCollection, lastPlayed: Date.now() } },
      context: playlistSource(),
    });
  }, [items, onShuffle, shufflePlay, playlistSource, recentCollection, recentOnlineArtist]);

  const handleAddToQueue = useCallback(async () => {
    if (onAddToQueue) {
      onAddToQueue();
      return;
    }
    try {
      const songs = await resolveSongsFromItems(items);
      if (songs.length === 0) return;

      useLibraryStore.getState().addMultipleToNext(songs, true, playlistSource());
      clearSelection();
    } catch (error) {
      toast.error(errorMessage(error, 'loadSongs'));
    }
  }, [items, onAddToQueue, clearSelection, playlistSource]);

  const handleAddToPlaylist = useCallback(async () => {
    const loading = toast.loading(t('menu.loadingSongs'));
    try {
      const songs = await resolveSongsFromItems(items);
      if (songs.length)
        openAddToPlaylist(songs, {
          fromPlaylist: items.some((item) => getMusicItemType(item) === 'playlist'),
        });
      else toast.error(t('menu.noSongsToAdd'));
    } catch (error) {
      toast.error(errorMessage(error, 'loadPlaylist'));
    } finally {
      toast.dismiss(loading);
    }
  }, [items, openAddToPlaylist, t]);

  const handleAddToLibrary = useCallback(async () => {
    try {
      const songs = await resolveSongsFromItems(items);
      if (!(await addSongsToLibrary(songs))) return;
      clearSelection();
      toast.success(t('menu.addedToLibrary'));
    } catch (error) {
      console.error(error);
      toast.error(t('errors.addToLibrary'));
    }
  }, [items, clearSelection, t]);

  const handleFavorite = useCallback(async () => {
    if (favoriteArtistName !== undefined) {
      await useLibraryStore.getState().toggleFavoriteArtist(toFavoriteArtist(firstItem));
      return;
    }
    const songs = await resolveSongsFromItems(items);
    if (songs.length === 0) return;

    const allAreFav = songs.every((s) => isFavorite(s));
    const targetIsFavorite = !allAreFav;

    for (const s of songs) {
      const currentFav = isFavorite(s);
      if (currentFav !== targetIsFavorite) {
        await toggleFavorite(s);
      }
    }
  }, [items, firstItem, favoriteArtistName, isFavorite, toggleFavorite]);

  const handleDislike = useCallback(async () => {
    // Recent-playback entries resolve to their library or online song first.
    const songs = await resolveSongsFromItems(items);
    // A mixed selection only marks the songs that are not loved.
    await useLibraryStore
      .getState()
      .setDisliked(
        isAllDisliked ? songs : songs.filter((song) => !isFavorite(song)),
        !isAllDisliked,
      );
    clearSelection();
  }, [items, isAllDisliked, isFavorite, clearSelection]);

  const handleDeleteFromLibrary = useCallback(() => {
    handleDeleteFromLibraryAction({
      items,
      clearSelection,
      openDeleteConfirm,
      triggerLibraryUpdate,
      triggerPlaylistUpdate,
      onDeleted,
    });
  }, [
    items,
    clearSelection,
    openDeleteConfirm,
    triggerLibraryUpdate,
    triggerPlaylistUpdate,
    onDeleted,
  ]);

  const handleDeleteOrRemove = useCallback(() => {
    handleDeleteOrRemoveAction({
      items,
      count,
      context,
      playlistId,
      onDelete,
      onDeleted,
      clearSelection,
      openDeleteConfirm,
      triggerLibraryUpdate,
      triggerPlaylistUpdate,
      removeFromRecent,
      handleDeleteFromLibrary,
    });
  }, [
    items,
    count,
    context,
    playlistId,
    onDelete,
    onDeleted,
    clearSelection,
    openDeleteConfirm,
    triggerLibraryUpdate,
    triggerPlaylistUpdate,
    removeFromRecent,
    handleDeleteFromLibrary,
  ]);

  const handleShowAlbum = useCallback(async () => {
    await handleShowAlbumAction({
      isSingle,
      firstItem,
      clearSelection,
      push,
      onNavigate,
    });
  }, [isSingle, firstItem, push, clearSelection, onNavigate]);

  const handleShowArtist = useCallback(() => {
    void handleShowArtistAction({
      isSingle,
      firstItem,
      clearSelection,
      onNavigate,
    }).catch(console.error);
  }, [isSingle, firstItem, clearSelection, onNavigate]);

  const handleProperties = useCallback(async () => {
    await handlePropertiesAction({
      onShowProperties,
      isSingle,
      firstItem,
      openProperties,
    });
  }, [isSingle, firstItem, openProperties, onShowProperties]);

  const handleEdit = useCallback(async () => {
    if (onEdit) {
      onEdit();
      return;
    }
    if (!isSingle || !firstItem) return;

    const type = getMusicItemType(firstItem);
    if (type !== 'song' && type !== 'file') return;

    const songs = await resolveSongsFromItems([firstItem]);
    const song = songs.find((s) => typeof s.id === 'number' || s.online);
    if (song) openEditSong(song);
  }, [firstItem, isSingle, onEdit, openEditSong]);

  const readOnly = useLibraryStore(
    (state) =>
      context === 'playlist' &&
      playlistId !== undefined &&
      !!onlinePlaylistSource(state.userPlaylists?.get(playlistId)?.source),
  );
  const menuItems = useMemo(() => {
    const editType = firstItem ? getMusicItemType(firstItem) : '';
    const canDefaultEdit =
      isSingle &&
      !!firstItem &&
      (editType === 'song' || editType === 'file') &&
      (hasLibraryIdentity(firstItem) || ('online' in firstItem && Boolean(firstItem.online)));
    const canAddToPlaylist = items.every((i) => {
      const t = getMusicItemType(i);
      return (
        ('online' in i && Boolean(i.online)) ||
        hasLibraryIdentity(i) ||
        t === 'album' ||
        t === 'artist' ||
        t === 'playlist'
      );
    });

    const isSavedOnlinePlaylist =
      isSingle &&
      context === 'playlist_list' &&
      'source' in firstItem &&
      !!onlinePlaylistSource(firstItem.source);

    const groups = buildSongMenuGroups({
      t,
      items,
      context,
      count,
      isSingle,
      firstItem,
      hideSelect,
      selectText,
      isSelected,
      onSelect,
      onEdit: isSavedOnlinePlaylist
        ? undefined
        : (onEdit ?? (canDefaultEdit ? handleEdit : undefined)),
      onShowProperties,
      canAddToPlaylist,
      canRemoveFromPlaylist: !readOnly,
      canDeleteFromLibrary:
        !canAddToLibrary &&
        items.every(isDeletable) &&
        // Recently played collections offer this where their library songs are looked up.
        (context !== 'recent' || (isSingle && ['song', 'file'].includes(editType))),
      isSavedOnlinePlaylist,
      handleAddToLibrary: canAddToLibrary
        ? () => {
            void handleAddToLibrary();
          }
        : undefined,
      isFavoriteArtistMenu: favoriteArtistName !== undefined,
      isAllFavorited,
      isAllDisliked,
      handleDislike: () => {
        void handleDislike().catch(console.error);
      },
      handlePlay: () => {
        void handlePlay().catch(console.error);
      },
      handleShufflePlay: () => {
        void handleShufflePlay().catch(console.error);
      },
      handleAddToQueue: () => {
        void handleAddToQueue().catch(console.error);
      },
      handleAddToPlaylist: () => {
        void handleAddToPlaylist().catch(console.error);
      },
      handleFavorite: () => {
        void handleFavorite().catch(console.error);
      },
      handleProperties: () => {
        void handleProperties().catch(console.error);
      },
      handleShowAlbum: () => {
        void handleShowAlbum().catch(console.error);
      },
      handleShowArtist,
      handleDeleteOrRemove,
      handleDeleteFromLibrary,
    });

    return filterMenuGroupsByContext(groups, context, items);
  }, [
    readOnly,
    handlePlay,
    handleShufflePlay,
    handleAddToQueue,
    handleAddToPlaylist,
    handleFavorite,
    handleProperties,
    handleShowAlbum,
    handleShowArtist,
    handleDeleteOrRemove,
    handleEdit,
    canAddToLibrary,
    handleAddToLibrary,
    onSelect,
    onEdit,
    isSingle,
    favoriteArtistName,
    isAllFavorited,
    isAllDisliked,
    handleDislike,
    firstItem,
    context,
    hideSelect,
    selectText,
    isSelected,
    items,
    onShowProperties,
    count,
    handleDeleteFromLibrary,
    t,
  ]);

  return {
    menuItems,
    handlePlay,
    handleShufflePlay,
    handleAddToQueue,
    handleAddToPlaylist,
    handleFavorite,
    handleDeleteOrRemove,
    handleProperties,
  };
}
