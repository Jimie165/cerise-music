import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { invokeLocal } from '@/services/localService';
import type {
  FavoriteArtist,
  FavoritesDates,
  LibraryFolder,
  Playlist,
  SongMetadata,
} from '@/types';
import type { OnlineTrack } from '@shared/music-catalog';
import type { SortKey, SortOrder } from '@/utils/songSort';
import { sortSongs } from '@/utils/songSort';

export interface UpdateSongDetailsRequest {
  id: number;
  title: string;
  artist: string;
  album: string;
  album_artist?: string | null;
  year?: number | null;
  genre?: string | null;
  track_number?: number | null;
  track_total?: number | null;
  disc_number?: number | null;
  disc_total?: number | null;
  lyrics_text?: string | null;
  lyrics_source_path?: string | null;
  lyrics_offset_ms: number;
  artwork_source_path?: string | null;
  remove_artwork?: boolean;
  video_artwork_source_path?: string | null;
  remove_video_artwork?: boolean;
  portrait_video_artwork_source_path?: string | null;
  remove_portrait_video_artwork?: boolean;
  metadata_overridden: boolean;
}

export interface AlbumFieldUpdate<T> {
  value: T | null;
}

export interface UpdateAlbumSongDetails {
  id: number;
  album?: AlbumFieldUpdate<string>;
  artist?: AlbumFieldUpdate<string>;
  album_artist?: AlbumFieldUpdate<string>;
  genre?: AlbumFieldUpdate<string>;
  year?: AlbumFieldUpdate<number>;
  track_number?: AlbumFieldUpdate<number>;
  track_total?: AlbumFieldUpdate<number>;
  disc_number?: AlbumFieldUpdate<number>;
  disc_total?: AlbumFieldUpdate<number>;
  online?: AlbumFieldUpdate<OnlineTrack>;
  metadata_overridden?: boolean;
}

export interface UpdateAlbumDetailsRequest {
  ids: number[];
  updates: UpdateAlbumSongDetails[];
  artwork_source_path?: string | null;
  remove_artwork?: boolean;
  video_artwork_source_path?: string | null;
  remove_video_artwork?: boolean;
  portrait_video_artwork_source_path?: string | null;
  remove_portrait_video_artwork?: boolean;
}

export interface AddLibraryFolderResult {
  songs: SongMetadata[];
  existing_folder: boolean;
  excluded_songs: SongMetadata[];
}

export interface RestoreExcludedSongsResult {
  songs: SongMetadata[];
  restored_count: number;
  missing_count: number;
}

export interface ScopedIgnoredDirNames {
  common: string[];
  music: string[];
}

/** How many library songs carry the same album and artist tags. */
export type AlbumSongCount = Partial<Pick<SongMetadata, 'album' | 'artist'>> & { count: number };

type SnapshotSong = Pick<
  SongMetadata,
  | 'path'
  | 'title'
  | 'artist'
  | 'album'
  | 'cover_path'
  | 'embedded_cover_path'
  | 'artwork_path'
  | 'video_artwork_path'
  | 'portrait_video_artwork_path'
>;

const visibleSongs = (songs: SongMetadata[]) =>
  useOnlineMusicSettings.getState().enabled ? songs : songs.filter((s) => !s.online);
export const libraryService = {
  ensureSong: (song: SongMetadata): Promise<SongMetadata> =>
    song.online ? invokeLocal('library.registerOnline', { song }) : Promise.resolve(song),
  refreshOnlineSong: (song: SongMetadata): Promise<SongMetadata> =>
    invokeLocal('library.refreshOnlineSong', { track: song.online }),
  getFolders: (): Promise<LibraryFolder[]> => invokeLocal('library.getFolders', {}),
  addFolder: (folder: string): Promise<AddLibraryFolderResult> =>
    invokeLocal<AddLibraryFolderResult>('library.addFolder', { folder }).then((result) => ({
      ...result,
      songs: visibleSongs(result.songs),
    })),
  removeFolder: (folder: string): Promise<LibraryFolder[]> =>
    invokeLocal('library.removeFolder', { folder }),
  refreshLibrary: (): Promise<void> => invokeLocal('library.refreshLibrary', {}),
  getCustomLyrics: (id: number): Promise<string | null> => invokeLocal('lyrics.getCustom', { id }),
  getIgnoredDirNames: (): Promise<string[]> => invokeLocal('library.getIgnoredDirNames', {}),
  setIgnoredDirNames: (names: string[]): Promise<string[]> =>
    invokeLocal('library.setIgnoredDirNames', { names }),
  getScopedIgnoredDirNames: (): Promise<ScopedIgnoredDirNames> =>
    invokeLocal('library.getScopedIgnoredDirNames', {}),
  setScopedIgnoredDirNames: (names: ScopedIgnoredDirNames): Promise<ScopedIgnoredDirNames> =>
    invokeLocal('library.setScopedIgnoredDirNames', { names }),
  getOnlineLibraryEntries: (): Promise<{ id: number; path: string }[]> =>
    invokeLocal('library.getOnlineLibraryEntries', {}),
  addOnlineSongs: (ids: number[]): Promise<void> => invokeLocal('library.addOnlineSongs', { ids }),
  getLibrarySongs: (): Promise<SongMetadata[]> =>
    invokeLocal<SongMetadata[]>('library.getLibrarySongs', {}).then(visibleSongs),
  getAlbumSongCounts: (): Promise<AlbumSongCount[]> =>
    invokeLocal('library.getAlbumSongCounts', {
      includeOnline: useOnlineMusicSettings.getState().enabled,
    }),
  getSnapshotSongs: (paths: string[]): Promise<SnapshotSong[]> =>
    invokeLocal('library.getSnapshotSongs', { paths }),
  getArchivedSongs: (): Promise<SongMetadata[]> => invokeLocal('library.getArchivedSongs', {}),
  search: (query: string): Promise<SongMetadata[]> =>
    invokeLocal<SongMetadata[]>('library.search', { query }).then(visibleSongs),
  deleteMissingSong: (id: number, path: string): Promise<boolean> =>
    invokeLocal('library.deleteMissingSong', { id, path }),
  deleteSong: (id: number): Promise<void> => invokeLocal('library.deleteSong', { id }),
  restoreSong: (id: number): Promise<void> => invokeLocal('library.restoreSong', { id }),
  restoreExcludedSongs: (ids: number[]): Promise<RestoreExcludedSongsResult> =>
    invokeLocal<RestoreExcludedSongsResult>('library.restoreExcludedSongs', { ids }).then(
      (result) => ({ ...result, songs: visibleSongs(result.songs) }),
    ),
  updateSongDetails: (request: UpdateSongDetailsRequest): Promise<SongMetadata> =>
    invokeLocal('library.updateSongDetails', { request }),
  updateAlbumDetails: (request: UpdateAlbumDetailsRequest): Promise<SongMetadata[]> =>
    invokeLocal('library.updateAlbumDetails', { request }),
  batchDeleteSongs: (ids: number[]): Promise<void> =>
    invokeLocal('library.batchDeleteSongs', { ids }),
  toggleFavorite: (id: number): Promise<boolean> =>
    invokeLocal('library.toggleFavorite', {
      id,
      addToLibrary: useOnlineMusicSettings.getState().addFavoritesToLibrary,
    }),
  batchToggleFavorite: (ids: number[], isFavorite: boolean): Promise<void> =>
    invokeLocal('library.batchToggleFavorite', {
      ids,
      isFavorite,
      addToLibrary: useOnlineMusicSettings.getState().addFavoritesToLibrary,
    }),
  getFavorites: (sortOrder: 'asc' | 'desc' = 'asc'): Promise<SongMetadata[]> =>
    invokeLocal<SongMetadata[]>('library.getFavorites', { sortOrder }).then(visibleSongs),
  getFavoriteArtists: (): Promise<FavoriteArtist[]> => invokeLocal('library.getFavoriteArtists'),
  setArtistFavorite: (artist: FavoriteArtist, isFavorite: boolean): Promise<void> =>
    invokeLocal('library.setArtistFavorite', { ...artist, isFavorite }),
  getFavoritesDates: (): Promise<FavoritesDates> => invokeLocal('library.getFavoritesDates'),
  getPlaylists: (): Promise<Playlist[]> =>
    invokeLocal('library.getPlaylists', {
      includeOnline: useOnlineMusicSettings.getState().enabled,
    }),
  createPlaylist: (name: string, songIds?: number[]): Promise<Playlist & { song_count: number }> =>
    invokeLocal('library.createPlaylist', {
      name,
      ...(songIds && {
        songIds,
        addToLibrary: useOnlineMusicSettings.getState().addPlaylistSongsToLibrary,
      }),
    }),
  savePlaylist: (
    name: string,
    source: string,
    cover: string | null,
    songIds: number[],
  ): Promise<Playlist> =>
    invokeLocal('library.createPlaylist', { name, source, cover, songIds, addToLibrary: false }),
  syncPlaylist: (
    id: number,
    source: string,
    songIds: number[],
    details: { name?: string; cover?: string },
  ): Promise<void> => invokeLocal('library.syncPlaylist', { id, source, songIds, ...details }),
  deletePlaylist: (id: number): Promise<void> => invokeLocal('library.deletePlaylist', { id }),
  renamePlaylist: (id: number, name: string): Promise<void> =>
    invokeLocal('library.renamePlaylist', { id, name }),
  addToPlaylist: (playlistId: number, songId: number): Promise<void> =>
    invokeLocal('library.addToPlaylist', {
      playlistId,
      songId,
      addToLibrary: useOnlineMusicSettings.getState().addPlaylistSongsToLibrary,
    }),
  batchAddToPlaylist: (playlistId: number, songIds: number[]): Promise<number> =>
    invokeLocal('library.batchAddToPlaylist', {
      playlistId,
      songIds,
      addToLibrary: useOnlineMusicSettings.getState().addPlaylistSongsToLibrary,
    }),
  removeFromPlaylist: (playlistId: number, songId: number): Promise<void> =>
    invokeLocal('library.removeFromPlaylist', { playlistId, songId }),
  batchRemoveFromPlaylist: (playlistId: number, songIds: number[]): Promise<void> =>
    invokeLocal('library.batchRemoveFromPlaylist', { playlistId, songIds }),
  batchRemovePlaylistItems: (playlistId: number, uniqueIds: number[]): Promise<void> =>
    invokeLocal('library.batchRemovePlaylistItems', { playlistId, uniqueIds }),
  reorderPlaylistSongs: (playlistId: number, songIds: number[]): Promise<void> =>
    invokeLocal('library.reorderPlaylistSongs', { playlistId, songIds }),
  updatePlaylistInfo: (id: number, name: string, description?: string): Promise<void> =>
    invokeLocal('library.updatePlaylistInfo', { id, name, description }),
  updatePlaylistCover: (id: number, coverPath: string): Promise<void> =>
    invokeLocal('library.updatePlaylistCover', { id, coverPath }),
  getPlaylistSongs: (id: number): Promise<SongMetadata[]> =>
    invokeLocal<SongMetadata[]>('library.getPlaylistSongs', { id }).then(visibleSongs),
  getPlaylistCoverPaths: async (
    id: number,
    settings: { sortKey: SortKey; sortOrder: SortOrder },
  ): Promise<string[]> => {
    const includeOnline = useOnlineMusicSettings.getState().enabled;
    if (settings.sortKey === 'manual') {
      return invokeLocal('library.getPlaylistCoverPaths', {
        id,
        includeOnline,
        reversed: settings.sortOrder === 'desc',
      });
    }
    const entries = await invokeLocal<
      Pick<SongMetadata, 'title' | 'artist' | 'album' | 'duration' | 'cover_path'>[]
    >('library.getPlaylistCoverEntries', { id, includeOnline });
    const covers = sortSongs(entries, settings.sortKey, settings.sortOrder)
      .map((song) => song.cover_path)
      .filter((path): path is string => Boolean(path));
    return [...new Set(covers)].slice(0, 4);
  },
  markPlaylistAsPlayed: (id: number): Promise<void> =>
    invokeLocal('library.markPlaylistAsPlayed', { id }),
  savePlayQueue: (songIds: number[]): Promise<void> =>
    invokeLocal('library.savePlayQueue', { songIds }),
  getPlayQueue: (): Promise<SongMetadata[]> => invokeLocal('library.getPlayQueue', {}),
  clearPlayQueue: (): Promise<void> => invokeLocal('library.clearPlayQueue', {}),
};
