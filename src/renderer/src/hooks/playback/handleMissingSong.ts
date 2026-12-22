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
        toast.error('删除失败，请重试');
      }
    },
    canRemove
      ? `“${song.title}”的文件可能已被移动或删除。要从资料库删除这首歌吗？删除后会取消喜爱，并从播放列表和播放队列中移除。`
      : `“${song.title}”的文件可能已被移动或删除，请检查后重试。`,
    '找不到歌曲文件',
    canRemove ? '从资料库删除' : '知道了',
  );
  return true;
}
