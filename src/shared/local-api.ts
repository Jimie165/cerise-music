import type { OnlineTrack, OnlineQuality } from '@shared/music-catalog.js';
export interface NearbyTrack {
  track: OnlineTrack;
  quality: OnlineQuality;
}
/** Payload of `audio:prepared`: an online song that is ready to play, and its actual quality. */
export interface PreparedAudio {
  path: string;
  quality: string;
}
/** Selectable sizes of the online song cache, in GB. */
export const AUDIO_CACHE_LIMITS = [1, 2, 5, 10] as const;
export type AudioCacheLimit = (typeof AUDIO_CACHE_LIMITS)[number];
export interface AudioCacheLocation {
  directory: string;
  /** Whether the user chose the folder. */
  custom: boolean;
  /** Whether the default folder stands in for the chosen one, which cannot be used. */
  fallback: boolean;
}
export interface AudioCacheStatus extends AudioCacheLocation {
  /** Bytes taken by saved songs, or null while none can be saved. */
  usage: number | null;
}
export const LOCAL_METHODS = [
  'lyrics.getCustom',
  'lyrics.saveIfMissing',
  'onlineLyrics.get',
  'onlineLyrics.save',
  'file.metadata',
  'file.originalMetadata',
  'file.readFolder',
  'file.readText',
  'audio.beginLoad',
  'audio.prefetch',
  'audio.warm',
  'audioCache.location',
  'audioCache.status',
  'audioCache.setLimit',
  'audioCache.clear',
  'audioCache.chooseDirectory',
  'audioCache.resetDirectory',
  'audio.queueNext',
  'audio.setCrossfade',
  'audio.setAutoMix',
  'audio.confirmAdvance',
  'audio.online',
  'audio.details',
  'audio.load',
  'audio.play',
  'audio.pause',
  'audio.resume',
  'audio.stop',
  'audio.seek',
  'audio.metadata',
  'audio.snapshot',
  'audio.setVolume',
  'audio.setVolumeBalance',
  'audio.outputs',
  'audio.output',
  'audio.setOutput',
  'audio.setReactive',
  'audio.lyrics',
  'library.registerOnline',
  'library.refreshOnlineSong',
  'library.getFolders',
  'library.addFolder',
  'library.removeFolder',
  'library.scanLibrary',
  'library.refreshLibrary',
  'library.getIgnoredDirNames',
  'library.setIgnoredDirNames',
  'library.getScopedIgnoredDirNames',
  'library.setScopedIgnoredDirNames',
  'library.getLibrarySongs',
  'library.getAlbumSongCounts',
  'library.getOnlineLibraryEntries',
  'library.addOnlineSongs',
  'library.getSnapshotSongs',
  'library.getArchivedSongs',
  'library.search',
  'library.deleteMissingSong',
  'library.deleteSong',
  'library.restoreSong',
  'library.restoreExcludedSongs',
  'library.updateSongDetails',
  'library.updateAlbumDetails',
  'library.batchDeleteSongs',
  'library.toggleFavorite',
  'library.batchToggleFavorite',
  'library.getFavorites',
  'library.getFavoritesDates',
  'library.getFavoriteArtists',
  'library.setArtistFavorite',
  'library.getPlaylists',
  'library.createPlaylist',
  'library.syncPlaylist',
  'library.deletePlaylist',
  'library.renamePlaylist',
  'library.addToPlaylist',
  'library.batchAddToPlaylist',
  'library.removeFromPlaylist',
  'library.batchRemoveFromPlaylist',
  'library.batchRemovePlaylistItems',
  'library.reorderPlaylistSongs',
  'library.updatePlaylistInfo',
  'library.updatePlaylistCover',
  'library.getPlaylistSongs',
  'library.getPlaylistCoverPaths',
  'library.getPlaylistCoverEntries',
  'library.markPlaylistAsPlayed',
  'library.savePlayQueue',
  'library.getPlayQueue',
  'library.clearPlayQueue',
  'history.getSettings',
  'history.setEnabled',
  'history.clear',
  'history.export',
  'history.listeningHours',
  'history.songStats',
  'history.recommendationProfile',
  'history.getDisliked',
  'history.setDisliked',
  'history.dislikedSongs',
  'history.clearDisliked',
  'history.recordQueue',
  'history.recordSearch',
  'history.recordActivity',
  'history.recordActivityBatch',
] as const;
export type LocalMethod = (typeof LOCAL_METHODS)[number];
/** Reachable only from the main process; the renderer cannot invoke these. */
export type InternalLocalMethod =
  | 'file.coverThumbnail'
  | 'stream.details'
  | 'history.recordPlaybackError'
  | 'history.expire'
  | 'audio.prepare'
  | 'audio.setMixPlan'
  | 'audio.captureStart'
  | 'audio.captureRead'
  | 'audio.testOutput'
  | 'loudness.get'
  | 'loudness.measure';

export type PlaybackTrigger =
  | 'select'
  | 'auto'
  | 'next'
  | 'previous'
  | 'repeat'
  | 'restore'
  | 'reload';
export type PlaybackEndReason = 'skip_next' | 'skip_previous' | 'switch' | 'reload';
export type HistoryContextType = 'library' | 'album' | 'artist' | 'playlist' | 'search' | 'recent';
/** Sent with every audio load: why this song starts, and how the previous listen ended. */
export interface PlaybackHistoryInfo {
  origin?: Record<string, unknown>;
  trigger: PlaybackTrigger;
  context_type: HistoryContextType | null;
  context_ref: string | null;
  user_queued: boolean;
  shuffle: boolean;
  repeat_mode: 'off' | 'all' | 'one';
  end_reason: PlaybackEndReason;
  expected_session: number;
}
export interface FileDialogOptions {
  directory?: boolean;
  multiple?: boolean;
  filters?: { name: string; extensions: string[] }[];
  title?: string;
}
export interface LocalEvent {
  name: string;
  payload: unknown;
}

export interface GaplessSong {
  path: string;
  duration?: number;
  cover_path?: string | null;
  online?: OnlineTrack;
}
