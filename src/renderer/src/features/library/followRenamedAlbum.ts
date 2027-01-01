import {
  albumKey,
  albumName,
  buildAlbums,
  countAlbumSongs,
} from '@/features/library/utils/grouping';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { RecentItem, SongMetadata } from '@/types';
import { albumRecentItem } from '@/utils/musicItemUtils';

/**
 * Moves the history entry of an album to its new name once no song carries the old one.
 * `previous` is one of the `songs` as it was before they were edited.
 */
export async function followRenamedAlbum(previous: SongMetadata, songs: SongMetadata[]) {
  const isAlbum = (item: RecentItem, key: string) =>
    item.id.startsWith('album:') && albumKey({ album: item.title, artist: item.artist }) === key;
  const albums = buildAlbums(songs, 'name');
  // Restoring the original tags can split an album, which leaves no single one to follow.
  if (albums.length !== 1) return;
  const [album] = albums;
  const oldKey = albumKey(previous);
  const newKey = albumKey(album.songs[0]);
  const oldName = albumName(previous);
  if (newKey === oldKey && album.name === oldName) return;
  const hasEntry = (items: RecentItem[]) => items.some((item) => isAlbum(item, oldKey));
  if (!hasEntry(useLibraryStore.getState().recentHistory)) return;
  const groups = await libraryService.getAlbumSongCounts();
  // Spellings that differ only in case are one album. Going from one to another renames it once
  // the old one is gone; going to another album does so only once no spelling is left.
  const remains = groups.some(
    (group) => albumKey(group) === oldKey && (newKey !== oldKey || albumName(group) === oldName),
  );
  if (remains) return;

  const renamed: RecentItem = {
    ...albumRecentItem(album.name, album.artist, album.songs, album.cover_path),
    songCount: countAlbumSongs(groups).get(newKey),
  };
  useLibraryStore.setState(({ recentHistory }) => {
    if (!hasEntry(recentHistory)) return {};
    // The new name may have an entry of its own: the one played last keeps its place.
    const index = recentHistory.findIndex((item) => isAlbum(item, oldKey) || isAlbum(item, newKey));
    return {
      recentHistory: recentHistory.flatMap((item, i) => {
        if (i === index) return [{ ...renamed, lastPlayed: item.lastPlayed }];
        return isAlbum(item, oldKey) || isAlbum(item, newKey) ? [] : [item];
      }),
    };
  });
}
