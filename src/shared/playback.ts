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

export interface CoreProbe {
  protocolVersion: 1;
  engine: 'cerise-core';
  cppStandard: number;
  capabilities: string[];
  snapshot: PlaybackSnapshot;
}

export type CoreErrorCode =
  | 'UNAVAILABLE'
  | 'PROTOCOL'
  | 'CANCELLED'
  | 'NOT_FOUND'
  | 'DECODE'
  | 'NETWORK'
  | 'OUTPUT_UNAVAILABLE';

export type CoreResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: CoreErrorCode; message: string } };
