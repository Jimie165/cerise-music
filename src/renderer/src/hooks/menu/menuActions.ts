import i18n from '@/i18n/index';
import { libraryService } from '@/services/libraryService';
import { resolveSongsFromItems, getMusicItemId } from '@/utils/musicItemUtils';
import type { MusicItem } from '@/utils/musicItemUtils';
import type { SongMetadata } from '@/types';
import { useLibraryStore } from '@/store/useLibraryStore';

function getRecord(item: MusicItem): Record<string, unknown> {
  return item as unknown as Record<string, unknown>;
}

export function getLibraryDeleteMessage(items: MusicItem[]): string {
  const songs = items.flatMap((item) =>
    'songs' in item && Array.isArray(item.songs) ? item.songs : [item as SongMetadata],
  );
  const hasLocal = songs.some((song) => !song.online);
  const hasOnline = songs.some((song) => song.online);
  const { title, name } = getRecord(items[0]);
  const count = items.length;
  const question =
    count === 1
      ? i18n.t('dialogs.deleteItem', { name: String(title ?? name) })
      : i18n.t('dialogs.deleteItems', { count });
  let effect = '';
  if (hasLocal && hasOnline) {
    effect = i18n.t('dialogs.alsoRemovedSome');
  } else if (hasLocal) {
    effect = i18n.t('dialogs.alsoRemoved', { count });
  } else if (songs.some((song) => useLibraryStore.getState().isFavorite(song))) {
    effect = i18n.t('dialogs.alsoUnfavorited', { count });
  }
  return effect ? i18n.t('dialogs.withEffect', { question, effect }) : question;
}

interface DeleteFromLibraryParams {
  items: MusicItem[];
  clearSelection: () => void;
  openDeleteConfirm: (
    items: MusicItem[],
    onConfirm: () => Promise<void> | void,
    message: string,
    title: string,
    confirmText: string,
  ) => void;
  triggerLibraryUpdate: () => void;
  triggerPlaylistUpdate: () => void;
  onDeleted?: () => void;
}

export function handleDeleteFromLibraryAction({
  items,
  clearSelection,
  openDeleteConfirm,
  triggerLibraryUpdate,
  triggerPlaylistUpdate,
  onDeleted,
}: DeleteFromLibraryParams) {
  if (items.length === 0) return;

  openDeleteConfirm(
    items,
    async () => {
      clearSelection();

      const songsToDelete = await resolveSongsFromItems(items);
      const store = useLibraryStore.getState();
      const ids = songsToDelete
        .map((song) => (song.online ? store.onlineLibraryIds.get(song.path!) : song.id))
        .filter((id): id is number => typeof id === 'number');
      const localIds = songsToDelete.flatMap((song) => (!song.online && song.id ? [song.id] : []));
      if (localIds.length) store.markSongsAsOptimisticallyDeleted(localIds);
      if (ids.length > 0) {
        try {
          await libraryService.batchDeleteSongs(ids);
          for (const song of songsToDelete) {
            if (!song.online && song.path) store.removeSongFromPlaylist(song.path);
          }
          if (localIds.length) await store.refreshLibrarySnapshots();
          await store.refreshFavorites();
          if (localIds.length)
            window.setTimeout(() => {
              useLibraryStore.getState().clearOptimisticallyDeletedSongs(localIds);
            }, 1500);
        } catch (error) {
          store.clearOptimisticallyDeletedSongs(localIds);
          throw error;
        }
      }

      triggerLibraryUpdate();
      triggerPlaylistUpdate();
      onDeleted?.();
    },
    getLibraryDeleteMessage(items),
    i18n.t('menu.deleteFromLibrary'),
    i18n.t('common.delete'),
  );
}

interface DeleteOrRemoveParams {
  items: MusicItem[];
  count: number;
  context: string;
  playlistId?: number;
  onDelete?: () => void;
  onDeleted?: () => void;
  clearSelection: () => void;
  openDeleteConfirm: (
    items: MusicItem[],
    onConfirm: () => Promise<void> | void,
    message: string,
    title: string,
    confirmText: string,
  ) => void;
  triggerLibraryUpdate: () => void;
  triggerPlaylistUpdate: () => void;
  removeFromRecent: (id: string) => void;
  handleDeleteFromLibrary: () => void;
}

export function handleDeleteOrRemoveAction({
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
}: DeleteOrRemoveParams) {
  if (items.length === 0) return;

  const hasFavorites = items.some((item) => {
    const id = getRecord(item).id;
    return id === 'favorites' || id === 'playlist:favorites';
  });
  if (hasFavorites && context === 'playlist_list') return;

  if (onDelete) {
    onDelete();
    return;
  }

  if (context === 'playlist_list') {
    openDeleteConfirm(
      items,
      async () => {
        clearSelection();
        for (const item of items) {
          const id = getRecord(item).id;
          if (typeof id === 'number') {
            await libraryService.deletePlaylist(id);
            removeFromRecent(`playlist:${id}`);
          }
        }
        triggerLibraryUpdate();
        triggerPlaylistUpdate();
        onDeleted?.();
      },
      i18n.t('dialogs.deletePlaylists', { count }),
      i18n.t('menu.deletePlaylist'),
      i18n.t('common.delete'),
    );
  } else if (context === 'playlist' && playlistId) {
    openDeleteConfirm(
      items,
      async () => {
        clearSelection();
        const uniqueIds = items
          .map((item) => getRecord(item).unique_id)
          .filter((id): id is number => typeof id === 'number');

        if (uniqueIds.length > 0) {
          try {
            await libraryService.batchRemovePlaylistItems(playlistId, uniqueIds);
            triggerLibraryUpdate();
            triggerPlaylistUpdate();
          } catch (e) {
            console.error('Failed to remove playlist items', e);
          }
        } else {
          const songIds = items
            .map((item) => getRecord(item).id)
            .filter((id): id is number => typeof id === 'number');
          if (songIds.length > 0) {
            try {
              await libraryService.batchRemoveFromPlaylist(playlistId, songIds);
              triggerLibraryUpdate();
              triggerPlaylistUpdate();
            } catch (e) {
              console.error('Failed to remove from playlist', e);
            }
          }
        }
      },
      i18n.t('dialogs.removeFromPlaylist', { count }),
      i18n.t('common.remove'),
      i18n.t('common.remove'),
    );
  } else if (context === 'recent') {
    openDeleteConfirm(
      items,
      () => {
        clearSelection();
        items.forEach((item) => {
          const id = getMusicItemId(item);
          if (id) removeFromRecent(id);
        });
      },
      i18n.t('dialogs.deleteRecords', { count }),
      i18n.t('menu.deleteRecord'),
      i18n.t('common.delete'),
    );
  } else if (context !== 'queue') {
    handleDeleteFromLibrary();
  }
}
