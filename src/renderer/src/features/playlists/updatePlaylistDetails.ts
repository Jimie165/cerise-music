import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { Playlist } from '@/types';

export async function updatePlaylistDetails(
  playlist: Playlist,
  name: string,
  description?: string,
  coverPath?: string,
) {
  const { id } = playlist;
  await libraryService.updatePlaylistInfo(id, name, description);
  const library = useLibraryStore.getState();
  if (coverPath !== playlist.cover_path) {
    await libraryService.updatePlaylistCover(id, coverPath || '');
    library.updateRecentItemCover(`playlist:${id}`, coverPath || null);
  }
  if (playlist.song_count !== undefined && name !== playlist.name)
    library.updateRecentItemSongCount(`playlist:${id}`, playlist.song_count, { name });
  library.triggerLibraryUpdate();
  library.triggerPlaylistUpdate();
}
