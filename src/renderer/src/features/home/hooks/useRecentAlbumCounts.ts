import { albumKey, countAlbumSongs } from '@/features/library/utils/grouping';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useLoad } from '@/hooks/useLoad';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { RecentItem } from '@/types';

/** Keeps the song counts of the library albums in the history current while they are shown. */
export function useRecentAlbumCounts(items: RecentItem[]): void {
  const libraryVersion = useLibraryStore((state) => state.libraryVersion);
  const online = useOnlineMusicSettings((state) => state.enabled);
  const albums = items.filter((item) => item.id.startsWith('album:'));
  useLoad(
    // Playing an album again moves it to the front, which needs no new counts.
    albums.length
      ? JSON.stringify([libraryVersion, online, albums.map((album) => album.id).sort()])
      : null,
    () => libraryService.getAlbumSongCounts(),
    (groups) => {
      const { updateRecentItemSongCount } = useLibraryStore.getState();
      const counts = countAlbumSongs(groups);
      for (const { id, title, artist } of albums)
        updateRecentItemSongCount(id, counts.get(albumKey({ album: title, artist })) ?? 0);
    },
    { defer: true },
  );
}
