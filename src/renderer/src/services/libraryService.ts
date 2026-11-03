import type { LibraryFolder, Playlist, SongMetadata } from '@/types';
import type { SortKey, SortOrder } from '@/utils/songSort';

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
  metadata_overridden: boolean;
}

export interface UpdateAlbumDetailsRequest {
  ids: number[];
  updates: UpdateAlbumSongDetails[];
  artwork_source_path?: string | null;
  remove_artwork?: boolean;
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

export const libraryService = {
  getFolders: (): Promise<LibraryFolder[]> => Promise.resolve([]),

  addFolder: (_folder: string): Promise<AddLibraryFolderResult> =>
    Promise.resolve({ songs: [], existing_folder: false, excluded_songs: [] }),

  removeFolder: (_folder: string): Promise<LibraryFolder[]> => Promise.resolve([]),

  scanLibrary: (_forceRestore = false): Promise<SongMetadata[]> => Promise.resolve([]),

  refreshLibrary: (): Promise<SongMetadata[]> => Promise.resolve([]),

  getIgnoredDirNames: (): Promise<string[]> => Promise.resolve([]),

  setIgnoredDirNames: (names: string[]): Promise<string[]> => Promise.resolve(names),

  getScopedIgnoredDirNames: (): Promise<ScopedIgnoredDirNames> =>
    Promise.resolve({ common: [], music: [] }),

  setScopedIgnoredDirNames: (names: ScopedIgnoredDirNames): Promise<ScopedIgnoredDirNames> =>
    Promise.resolve(names),

  getLibrarySongs: (): Promise<SongMetadata[]> => Promise.resolve([]),

  getArchivedSongs: (): Promise<SongMetadata[]> => Promise.resolve([]),

  search: (_query: string): Promise<SongMetadata[]> => Promise.resolve([]),

  deleteSong: (_id: number): Promise<void> => Promise.resolve(),

  restoreSong: (_id: number): Promise<void> => Promise.resolve(),

  restoreExcludedSongs: (_ids: number[]): Promise<RestoreExcludedSongsResult> =>
    Promise.resolve({ songs: [], restored_count: 0, missing_count: 0 }),

  updateSongDetails: (request: UpdateSongDetailsRequest): Promise<SongMetadata> =>
    Promise.resolve({
      id: request.id,
      title: request.title,
      artist: request.artist,
      album: request.album,
      duration: 0,
      lyrics_offset_ms: request.lyrics_offset_ms,
    }),

  updateAlbumDetails: (_request: UpdateAlbumDetailsRequest): Promise<SongMetadata[]> =>
    Promise.resolve([]),

  batchDeleteSongs: (_ids: number[]): Promise<void> => Promise.resolve(),

  toggleFavorite: (_songId: number): Promise<boolean> => Promise.resolve(false),

  batchToggleFavorite: (_ids: number[], _isFavorite: boolean): Promise<void> => Promise.resolve(),

  getFavorites: (_sortOrder?: 'asc' | 'desc'): Promise<SongMetadata[]> => Promise.resolve([]),

  incrementPlayCount: (_songId: number): Promise<void> => Promise.resolve(),

  getPlaylists: (): Promise<Playlist[]> => Promise.resolve([]),

  createPlaylist: (name: string): Promise<Playlist> =>
    Promise.resolve({
      id: Date.now(),
      name,
      cover_path: null,
      description: null,
      song_count: 0,
      last_played_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }),

  deletePlaylist: (_id: number): Promise<void> => Promise.resolve(),

  renamePlaylist: (_id: number, _name: string): Promise<void> => Promise.resolve(),

  addToPlaylist: (_playlistId: number, _songId: number): Promise<void> => Promise.resolve(),

  batchAddToPlaylist: (_playlistId: number, _songIds: number[]): Promise<void> => Promise.resolve(),

  removeFromPlaylist: (_playlistId: number, _songId: number): Promise<void> => Promise.resolve(),

  batchRemoveFromPlaylist: (_playlistId: number, _songIds: number[]): Promise<void> =>
    Promise.resolve(),

  batchRemovePlaylistItems: (_playlistId: number, _uniqueIds: number[]): Promise<void> =>
    Promise.resolve(),

  reorderPlaylistSongs: (_playlistId: number, _songIds: number[]): Promise<void> =>
    Promise.resolve(),

  updatePlaylistInfo: (_id: number, _name: string, _description?: string): Promise<void> =>
    Promise.resolve(),

  updatePlaylistCover: (_id: number, _coverPath: string): Promise<void> => Promise.resolve(),

  getPlaylistSongs: (_playlistId: number): Promise<SongMetadata[]> => Promise.resolve([]),

  getPlaylistCoverPaths: (
    _playlistId: number,
    _settings: { sortKey: SortKey; sortOrder: SortOrder },
  ): Promise<string[]> => Promise.resolve([]),

  markPlaylistAsPlayed: (_playlistId: number): Promise<void> => Promise.resolve(),

  savePlayQueue: (_songIds: number[]): Promise<void> => Promise.resolve(),

  getPlayQueue: (): Promise<SongMetadata[]> => Promise.resolve([]),

  clearPlayQueue: (): Promise<void> => Promise.resolve(),
};
