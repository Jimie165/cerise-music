import i18n from '@/i18n/index';
import toast from 'react-hot-toast';
import { libraryService } from '@/services/libraryService';
import { useDialogStore } from '@/store/useDialogStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { SongMetadata } from '@/types';

// The native core rejects a moved or deleted file with this message (see native/src/core/common.hpp).
const isMissingAudioFile = (error: unknown) =>
  error instanceof Error && error.message.includes('NOT_FOUND: Local audio file does not exist');

// Only a confirmed missing file should offer removal, not other playback errors.
export function handleMissingSong(error: unknown, song: SongMetadata): boolean {
  if (!isMissingAudioFile(error)) return false;

  const { id, path } = song;
  const canRemove = typeof id === 'number' && !!path && !song.online;
  useDialogStore.getState().openDeleteConfirm(
    [song],
    async () => {
      if (!canRemove) return;
      try {
        if (!(await libraryService.deleteMissingSong(id, path))) return;
        const store = useLibraryStore.getState();
        store.removeSongFromPlaylist(path);
        await store.refreshLibrarySnapshots();
        await store.refreshFavorites();
        store.triggerLibraryUpdate();
        store.triggerPlaylistUpdate();
      } catch (removeError) {
        console.error('Failed to remove missing song', removeError);
        toast.error(i18n.t('errors.deleteSong'));
      }
    },
    canRemove
      ? i18n.t('dialogs.missingSong', { title: song.title })
      : i18n.t('dialogs.missingFile', { title: song.title }),
    i18n.t('dialogs.fileNotFound'),
    canRemove ? i18n.t('menu.deleteFromLibrary') : i18n.t('dialogs.gotIt'),
  );
  return true;
}
