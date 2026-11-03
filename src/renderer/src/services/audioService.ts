import type { LyricsDocument, PlaybackSnapshot, SongMetadata } from '@/types';
import { parseLyrics } from '@/utils/lyrics/parseLyrics';
import { onlineLyricsService } from '@/services/onlineLyricsService';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { onlineLyricsText } from '@/features/library/dialogs/song-edit/onlineLyricsText';

const EMPTY_SNAPSHOT: PlaybackSnapshot = {
  session_id: 0,
  status: 'idle',
  path: null,
  position: 0,
  duration: null,
  volume: 1,
};

async function fetchOnlineLyricsText(path: string): Promise<string> {
  const url = new URL(path);
  return onlineLyricsText(
    await onlineLyricsService.fetch({
      provider: url.hostname,
      id: decodeURIComponent(url.pathname.slice(1)),
      title: '',
      artist: '',
      album: '',
      duration_ms: 0,
    }),
  );
}

export const audioService = {
  play: (path: string, metadata?: SongMetadata): Promise<PlaybackSnapshot> =>
    Promise.resolve({
      ...EMPTY_SNAPSHOT,
      path,
      status: 'playing',
      duration: metadata?.duration ?? null,
    }),

  load: (path: string, metadata?: SongMetadata): Promise<PlaybackSnapshot> =>
    Promise.resolve({
      ...EMPTY_SNAPSHOT,
      path,
      status: 'paused',
      duration: metadata?.duration ?? null,
    }),

  pause: (): Promise<PlaybackSnapshot> => Promise.resolve({ ...EMPTY_SNAPSHOT, status: 'paused' }),

  resume: (): Promise<PlaybackSnapshot> =>
    Promise.resolve({ ...EMPTY_SNAPSHOT, status: 'playing' }),

  seek: (position: number): Promise<number> => Promise.resolve(position),

  getPlaybackSnapshot: (): Promise<PlaybackSnapshot> => Promise.resolve(EMPTY_SNAPSHOT),

  setVolume: (_volume: number): Promise<void> => Promise.resolve(),

  getCurrentTime: (): Promise<number> => Promise.resolve(0),

  getLyrics: async (path: string): Promise<LyricsDocument> => {
    if (path.startsWith('online://')) {
      const saved = await onlineMusicService.lyricsOverride(path);
      const rawText = saved?.lyrics_text ?? (await fetchOnlineLyricsText(path));
      return parseLyrics({
        rawText,
        sourcePath: path,
        offsetMs: saved?.lyrics_offset_ms ?? 0,
      });
    }
    return parseLyrics({ rawText: '', sourcePath: path, offsetMs: 0 });
  },

  getRawLyrics: async (path: string): Promise<string | null> => {
    if (path.startsWith('online://')) {
      const saved = await onlineMusicService.lyricsOverride(path);
      return saved?.lyrics_text ?? fetchOnlineLyricsText(path);
    }
    return null;
  },

  listAudioOutputs: (): Promise<AudioOutputInfo[]> => Promise.resolve([]),

  getAudioOutput: (): Promise<AudioOutputState> =>
    Promise.resolve({ preference: null, active_device: null }),

  setAudioOutput: (_device: string | null): Promise<void> => Promise.resolve(),

  setReactiveBackgroundEnabled: (_enabled: boolean): Promise<void> => Promise.resolve(),
};

export interface AudioOutputInfo {
  id: string;
  name: string;
  is_system_default: boolean;
  is_active: boolean;
}

export interface AudioOutputState {
  preference: string | null;
  active_device: string | null;
}
