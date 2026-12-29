import { openOnlineDetail, openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import { openCreditedArtist } from '@/features/library/libraryNavigation';
import { fileService } from '@/services/fileService';
import {
  getMusicItemType,
  isOnlineArtistItem,
  resolveSongsFromItems,
} from '@/utils/musicItemUtils';
import { getRecentOnlineArtist } from '@/utils/recentCollections';
import type { RecentItem, SongMetadata } from '@/types';
import type { MusicItem } from '@/utils/musicItemUtils';
import type { AlbumData } from '@/features/library/components/AlbumGridView';

type NavigationView = { type: 'album_detail'; data: Partial<AlbumData> };

function getRecord(item: MusicItem): Record<string, unknown> {
  return item as unknown as Record<string, unknown>;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

interface HandleShowAlbumActionParams {
  isSingle: boolean;
  firstItem?: MusicItem;
  clearSelection: () => void;
  push: (value: NavigationView) => void;
  onNavigate?: () => void;
}

export async function handleShowAlbumAction({
  isSingle,
  firstItem,
  clearSelection,
  push,
  onNavigate,
}: HandleShowAlbumActionParams) {
  if (!isSingle || !firstItem) return;
  const item = getRecord(firstItem);
  const type = getMusicItemType(firstItem);
  if (item.online) {
    const song = (await resolveSongsFromItems([firstItem]))[0];
    if (song?.online) {
      clearSelection();
      await openOnlineTrackDetail(song.online, 'album', onNavigate);
    }
    return;
  }

  let albumName: string | undefined;
  if (item?.album) {
    albumName = stringValue(item.album);
  } else if (type === 'album') {
    albumName = stringValue(item.name) || stringValue(item.title);
  }

  if (!albumName && item.path) {
    const songs = await resolveSongsFromItems([firstItem]);
    if (songs.length > 0) albumName = songs[0].album;
  }

  if (albumName) {
    clearSelection();
    push({
      type: 'album_detail',
      data: {
        name: albumName,
        artist: stringValue(item.artist),
        songs: [],
        cover: stringValue(item.cover_path) || null,
      },
    });
    onNavigate?.();
  }
}

interface HandleShowArtistActionParams {
  isSingle: boolean;
  firstItem?: MusicItem;
  clearSelection: () => void;
  onNavigate?: () => void;
}

export async function handleShowArtistAction({
  isSingle,
  firstItem,
  clearSelection,
  onNavigate,
}: HandleShowArtistActionParams) {
  if (!isSingle || !firstItem) return;
  const item = getRecord(firstItem);
  const type = getMusicItemType(firstItem);
  if (item.online) {
    const song = (await resolveSongsFromItems([firstItem]))[0];
    if (song?.online) {
      clearSelection();
      await openOnlineTrackDetail(song.online, 'artist', onNavigate);
    }
    return;
  }
  if (isOnlineArtistItem(firstItem)) {
    const target = getRecentOnlineArtist(firstItem as RecentItem);
    if (!target) return;
    clearSelection();
    openOnlineDetail('artist', { ...target, cover: stringValue(item.cover_path) });
    onNavigate?.();
    return;
  }
  const songs =
    (type === 'album' || type === 'artist') && Array.isArray(item.songs)
      ? item.songs.filter((song): song is SongMetadata => typeof song === 'object' && song !== null)
      : [];
  const albumSongs = type === 'album' ? songs : [];
  const albumArtists = new Set(
    albumSongs
      .map((song) => song.album_artist?.trim())
      .filter((name): name is string => Boolean(name)),
  );
  const albumArtist = albumArtists.size === 1 ? Array.from(albumArtists)[0] : undefined;
  const artist =
    albumArtist ||
    stringValue(item.artist) ||
    (type === 'artist' ? stringValue(item.name) || stringValue(item.title) : undefined);
  if (artist) {
    const includeAlbumArtistSongs = type === 'album' && albumArtist === artist;
    const initialSongs = includeAlbumArtistSongs
      ? albumSongs.filter((song) => song.artist === artist || song.album_artist?.trim() === artist)
      : [];
    openCreditedArtist(
      songs,
      {
        name: artist,
        count: initialSongs.length,
        albumCount: new Set(initialSongs.map((song) => song.album)).size,
        songs: initialSongs,
        cover: initialSongs.find((song) => song.cover_path)?.cover_path || null,
        includeAlbumArtistSongs,
      },
      onNavigate,
    );
  }
}

interface HandlePropertiesActionParams {
  onShowProperties?: () => void;
  isSingle: boolean;
  firstItem?: MusicItem;
  openProperties: (song: SongMetadata) => void;
}

export async function handlePropertiesAction({
  onShowProperties,
  isSingle,
  firstItem,
  openProperties,
}: HandlePropertiesActionParams) {
  if (onShowProperties) {
    onShowProperties();
    return;
  }

  if (!isSingle || !firstItem) return;
  let songToCheck = firstItem as SongMetadata;
  const item = getRecord(firstItem);
  if (
    !songToCheck.online &&
    getMusicItemType(firstItem) === 'file' &&
    typeof item.path === 'string'
  ) {
    try {
      const meta = await fileService.getMetadata(item.path);
      if (meta) songToCheck = meta;
    } catch (error) {
      console.warn(`Failed to fetch metadata for ${item.path}`, error);
    }
  }
  openProperties(songToCheck);
}
