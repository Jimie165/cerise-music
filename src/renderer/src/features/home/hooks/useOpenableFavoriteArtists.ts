import { useState } from 'react';
import { artistNameKey } from '@/features/library/utils/grouping';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useLoad } from '@/hooks/useLoad';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { FavoriteArtist, SongMetadata } from '@/types';

export interface OpenableFavoriteArtist {
  artist: FavoriteArtist;
  /** Set for an artist who opens in the library; empty until their songs have loaded. */
  songs?: SongMetadata[];
}

const noSongs: SongMetadata[] = [];

/**
 * The loved artists that can be opened: in the library where they were loved from it and still
 * have songs there, otherwise online, which leads nowhere while that is off.
 */
export function useOpenableFavoriteArtists(): OpenableFavoriteArtist[] {
  const favorites = useLibraryStore((s) => s.favoriteArtists);
  const libraryVersion = useLibraryStore((s) => s.libraryVersion);
  const online = useOnlineMusicSettings((s) => s.enabled);
  const artists = [...favorites.values()];
  // Turning online music off hides the online songs of the library too.
  const key = artists.some((artist) => !artist.id) ? `${libraryVersion}:${online}` : null;
  const [library, setLibrary] = useState<{ key: string; songs: Map<string, SongMetadata[]> }>();
  useLoad(
    key,
    () => libraryService.getLibrarySongs(),
    (all) =>
      setLibrary({ key: key!, songs: Map.groupBy(all, (song) => artistNameKey(song.artist)) }),
  );
  return artists.flatMap((artist): OpenableFavoriteArtist[] => {
    const songs = artist.id ? undefined : library?.songs.get(artistNameKey(artist.name));
    if (songs?.length) return [{ artist, songs }];
    if (!online) return [];
    return [!artist.id && library?.key !== key ? { artist, songs: noSongs } : { artist }];
  });
}
