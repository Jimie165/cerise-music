import type { MusicProvider, OnlineTrack } from '@/features/online-music/types';
import type { QueueContext, StationArtwork } from '@/utils/historyContext';
import type { Recommendation } from '@/utils/recommendation';

export interface SongMetadata {
  online?: OnlineTrack;
  id?: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover?: string | null;
  cover_path?: string | null;
  embedded_cover_path?: string | null;
  artwork_path?: string | null;
  video_artwork_path?: string | null;
  portrait_video_artwork_path?: string | null;
  path?: string;
  size?: number;
  sample_rate?: number;
  dolby_joc?: boolean;
  bit_depth?: number | null;
  bitrate?: number;
  album_artist?: string;
  year?: number;
  genre?: string;
  track_number?: number;
  track_total?: number;
  disc_number?: number;
  disc_total?: number;
  is_favorite?: boolean;
  lyrics_text?: string | null;
  lyrics_source_path?: string | null;
  lyrics_offset_ms?: number;
  is_queue_item?: boolean;
  /** Played manual queue item kept for Previous navigation, excluded from grouping and repeat-all loops. */
  is_played_queue_item?: boolean;
  /** Where the user added this queue item from; its plays are attributed there. */
  queue_context?: QueueContext | null;
  unique_id?: number;
  channels?: number;
}

export type LyricsOrigin = 'native-ttml' | 'lrc' | 'sylt' | 'plain';

export type LyricsTimingMode = 'none' | 'line' | 'word';

export type LyricsLineRole = 'main' | 'background' | 'timing-marker';

export interface LyricsWord {
  start_time_ms: number;
  end_time_ms?: number;
  text: string;
  romanization?: string;
}

export interface LyricsLine {
  id: string;
  parent_id?: string | null;
  role: LyricsLineRole;
  start_time_ms: number | null;
  end_time_ms: number | null;
  /** 行尾由下一时间标记推导，并非歌词提供的实际结束时间。 */
  end_time_inferred?: boolean;
  text: string;
  words: LyricsWord[];
  translation?: string | null;
  translations?: Record<string, string>;
  romanization?: string | null;
  agent_id?: string | null;
  is_duet?: boolean;
  section?: string | null;
  backgroundLine?: LyricsLine | null;
}

export interface LyricsAgent {
  id: string;
  type?: string | null;
  name?: string | null;
}

export interface LyricsMetadata {
  language?: string | null;
  songwriters?: string[] | null;
  agents?: LyricsAgent[] | null;
  duration_ms?: number | null;
}

export interface LyricsDocument {
  model: 'ttml';
  origin: LyricsOrigin;
  timing_mode: LyricsTimingMode;
  lines: LyricsLine[];
  metadata: LyricsMetadata;
  offset_ms: number;
}

export interface BackendTimedLyricsLine {
  time_ms: number | null;
  text: string;
  translation?: string | null;
}

export interface BackendLyricsData {
  lines: BackendTimedLyricsLine[];
  has_timestamps: boolean;
  offset_ms: number;
}

export interface LibraryFolder {
  id: number;
  path: string;
  folder_type: string;
  created_at: string;
}

export interface Playlist {
  source?: string | null;
  id: number;
  name: string;
  cover_path?: string | null;
  description?: string | null;
  song_count?: number;
  last_played_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** A loved artist; the online fields are null when loved from the library. */
export interface FavoriteArtist {
  name: string;
  provider: MusicProvider | null;
  id: string | null;
  cover: string | null;
}

export interface FavoritesDates {
  created_at: string | null;
  updated_at: string | null;
  last_played_at: string | null;
}

export interface RecentItem {
  station?: StationArtwork;
  recommendation?: Recommendation;
  id: string;
  type: 'file' | 'folder' | 'album' | 'artist' | 'playlist';
  title: string;
  /** The artist of a song; collections show `songCount` instead. */
  description: string;
  songCount?: number;
  cover?: string | null;
  cover_path?: string | null;
  path: string;
  lastPlayed: number;
  artist?: string;
  album?: string;
  isLibraryItem?: boolean;
  /** Online songs keep their track so they can be replayed; `online://` paths have no file. */
  online?: OnlineTrack;
  /** An ad hoc playlist keeps its original track order for replay. */
  songs?: SongMetadata[];
}

export type RepeatMode = 'off' | 'all' | 'one';

export type MediaKind = 'audio' | null;
export type PlaybackStatus = 'idle' | 'playing' | 'paused' | 'ended';

export interface PlaybackSnapshot {
  surround_channels?: 0 | 2 | 6 | 8;
  virtual_surround?: boolean;
  playback_rate?: number;
  mixing?: boolean;
  buffering?: boolean;
  output_unavailable?: boolean;
  session_id: number;
  status: PlaybackStatus;
  path: string | null;
  position: number;
  duration: number | null;
  volume: number;
  quality?: string | null;
}

export type PageId = 'home' | 'library' | 'online-music' | 'playlists' | 'settings' | 'search';
