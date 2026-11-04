export type MusicProvider = 'netease' | 'qq' | 'kugou';

// Stable identity never contains a temporary stream URL. Queue occurrences have separate IDs.
export type TrackSource =
  | { kind: 'local'; songId: string; path: string }
  | { kind: 'online'; provider: MusicProvider; trackId: string };

export interface PlaybackSnapshot {
  sessionId: number;
  revision: number;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  source: TrackSource | null;
  positionSeconds: number;
  durationSeconds: number | null;
  volume: number;
  buffering: boolean;
  outputUnavailable: boolean;
}
