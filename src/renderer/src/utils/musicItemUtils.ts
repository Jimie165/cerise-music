import type { SongMetadata, RecentItem, Playlist } from '@/types';
import { libraryService } from '@/services/libraryService';
import { fileService } from '@/services/fileService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { sortSongs } from '@/utils/songSort';
import { getRecentOnlineArtist } from '@/utils/recentCollections';
import type { ArtistData } from '@/features/library/utils/grouping';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import { songMatchesAlbum } from '@/features/library/utils/grouping';
import {
  fetchAllArtistSongs,
  fetchAllPlaylistTracks,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';

export type MusicItem = SongMetadata | RecentItem | Playlist | ArtistData | AlbumData;
type FlexibleMusicItem = MusicItem & Record<string, unknown>;

function asFlexibleMusicItem(item: unknown): FlexibleMusicItem | null {
  if (!item || typeof item !== 'object') return null;
  return item as FlexibleMusicItem;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

export function getAlbumMusicItemId(name: string, artist?: string): string {
  const albumName = name.trim() || 'Unknown Album';
  return albumName === 'Unknown Album'
    ? `album:${albumName}:${artist?.trim() || 'Unknown Artist'}`
    : `album:${albumName}`;
}

export function albumRecentItem(
  name: string,
  artist: string,
  songs: SongMetadata[],
  coverPath?: string | null,
): RecentItem {
  return {
    id: getAlbumMusicItemId(name, artist),
    type: 'album',
    title: name,
    artist,
    description: '',
    songCount: songs.length,
    cover_path: coverPath ?? songs[0]?.cover_path,
    path: songs[0]?.path ?? '',
    lastPlayed: Date.now(),
    isLibraryItem: true,
  };
}

export function getMusicItemId(rawItem: unknown): string {
  const item = asFlexibleMusicItem(rawItem);
  if (!item) return '';

  const type = item.type;
  if (
    typeof type === 'string' &&
    ['album', 'artist', 'playlist', 'folder'].includes(type) &&
    item.id !== undefined
  ) {
    return asString(item.id);
  }

  if (
    typeof item.id === 'string' &&
    (item.id.startsWith('playlist:') ||
      item.id.startsWith('album:') ||
      item.id.startsWith('artist:'))
  ) {
    return item.id;
  }

  if (item.song_count !== undefined && item.updated_at !== undefined) {
    return `playlist:${asString(item.id)}`;
  }

  if (item.name && item.songs && Array.isArray(item.songs)) {
    if (item.artist && item.albumCount === undefined) {
      return getAlbumMusicItemId(asString(item.name), asString(item.artist));
    }
    return `artist:${asString(item.name)}`;
  }

  if (typeof item.path === 'string') return item.path;

  if (item.id !== undefined) return asString(item.id);
  return '';
}

export function getMusicItemType(rawItem: unknown): string {
  const item = asFlexibleMusicItem(rawItem);
  if (!item) return 'song';
  if (typeof item.type === 'string') return item.type;

  if (item.count !== undefined && item.albumCount !== undefined) return 'artist';
  if (item.artist && item.songs && !item.duration) return 'album';

  if (typeof item.id === 'string' && item.id.startsWith('playlist:')) return 'playlist';
  if (item.id !== undefined && item.song_count !== undefined) return 'playlist';

  if (item.artist && item.album && item.title) return 'song';

  if (item.path) return 'file';

  return 'song';
}

/** An artist of a platform, as recorded by `artistRecentItem`. */
export const isOnlineArtistItem = (item: unknown): boolean =>
  asString(asFlexibleMusicItem(item)?.id).startsWith('online-artist://');

export async function resolveSongsFromItems(items: unknown[]): Promise<SongMetadata[]> {
  const songs: SongMetadata[] = [];

  for (const rawItem of items) {
    const item = asFlexibleMusicItem(rawItem);
    if (!item) continue;

    const type = getMusicItemType(item);

    try {
      if (type === 'playlist') {
        if (Array.isArray(item.songs)) {
          songs.push(...(item.songs as SongMetadata[]));
          continue;
        }
        const idStr = asString(item.id);
        if (idStr.startsWith('online-playlist://')) {
          const url = new URL(idStr);
          const provider = url.hostname;
          if (provider === 'qq' || provider === 'netease' || provider === 'kugou') {
            const tracks = await fetchAllPlaylistTracks(
              provider,
              decodeURIComponent(url.pathname.slice(1)),
            );
            songs.push(...tracks.map(onlineTrackMetadata));
          }
          continue;
        }
        const cleanId = idStr.replace('playlist:', '');
        const settings = useLibraryStore.getState().getPlaylistSettings(cleanId);

        if (cleanId === 'favorites') {
          const favs = await libraryService.getFavorites(
            settings.sortKey === 'manual' ? settings.sortOrder : 'asc',
          );
          songs.push(
            ...(settings.sortKey === 'manual'
              ? favs
              : sortSongs(favs, settings.sortKey, settings.sortOrder)),
          );
        } else {
          const plId = parseInt(cleanId, 10);
          if (!isNaN(plId)) {
            const plSongs = await libraryService.getPlaylistSongs(plId);
            songs.push(...sortSongs(plSongs, settings.sortKey, settings.sortOrder));
          }
        }
      } else if (type === 'album') {
        if (item.songs && Array.isArray(item.songs) && item.songs.length > 0) {
          songs.push(...(item.songs as SongMetadata[]));
        } else {
          const all = await libraryService.getLibrarySongs();
          const albumSongs = all.filter((s) =>
            songMatchesAlbum(s, asString(item.title), asString(item.artist)),
          );
          songs.push(...albumSongs);
        }
      } else if (type === 'artist') {
        if (item.songs && Array.isArray(item.songs) && item.songs.length > 0) {
          songs.push(...(item.songs as SongMetadata[]));
        } else if (isOnlineArtistItem(item)) {
          const artist = getRecentOnlineArtist(item as RecentItem);
          if (artist)
            songs.push(
              ...(await fetchAllArtistSongs(artist.provider, artist.id)).map(onlineTrackMetadata),
            );
        } else {
          const all = await libraryService.getLibrarySongs();
          const artistSongs = all.filter((s) => s.artist === asString(item.title));
          songs.push(...artistSongs);
        }
      } else if (type === 'folder') {
        if (typeof item.path === 'string') {
          const folderSongs = await fileService.readFolder(item.path);
          songs.push(...folderSongs);
        }
      } else if (type === 'file' || type === 'song' || !type) {
        if (typeof item.path === 'string') {
          const recentOnline = item.type === 'file' ? (item as RecentItem).online : undefined;
          if (recentOnline) {
            songs.push(onlineTrackMetadata(recentOnline));
          } else if (item.online || (typeof item.id === 'number' && item.title && item.artist)) {
            songs.push(item as SongMetadata);
          } else {
            let meta: SongMetadata | null = null;
            try {
              meta = await fileService.getMetadata(item.path);
            } catch (error) {
              console.warn(`Failed to read metadata for ${item.path}`, error);
            }

            if (meta) {
              songs.push(meta);
            } else {
              songs.push({
                id: asNumber(item.id),
                path: item.path,
                title: asString(item.title) || item.path.split(/[\\/]/).pop() || 'Unknown',
                artist: asString(item.artist) || asString(item.description) || 'Unknown Artist',
                album: asString(item.album) || 'Unknown Album',
                duration: asNumber(item.duration) ?? 0,
                cover: null,
                cover_path: asString(item.cover_path) || null,
              });
            }
          }
        }
      }
    } catch (error) {
      if (asString(item.id).startsWith('online-playlist://') || isOnlineArtistItem(item))
        throw error;
      console.error(
        `Failed to resolve songs for item ${asString(item.title) || asString(item.id)}`,
        error,
      );
    }
  }

  return songs;
}

type SongLinkFields = Pick<SongMetadata, 'artist' | 'album' | 'online'>;

/** Whether the song carries enough artist info to open an artist page. */
export function canOpenSongArtist(song: SongLinkFields): boolean {
  const track = song.online;
  if (!track) return Boolean(song.artist?.trim());
  // Without artist links the artist is looked up through the album.
  return track.artists?.length
    ? track.artists.some((artist) => artist.id)
    : Boolean(track.album_id);
}

/** Whether the song carries enough album info to open an album page. */
export function canOpenSongAlbum(song: SongLinkFields): boolean {
  return song.online ? Boolean(song.online.album_id) : Boolean(song.album?.trim());
}
