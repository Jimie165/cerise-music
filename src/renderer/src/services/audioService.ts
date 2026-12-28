import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { onlineLyricsText } from '@/features/library/dialogs/song-edit/onlineLyricsText';
import type {
  BackendTimedLyricsLine,
  LyricsDocument,
  PlaybackSnapshot,
  SongMetadata,
} from '@/types';
import { parseLyrics } from '@/utils/lyrics/parseLyrics';
import type {
  AudioCacheLimit,
  AudioCacheLocation,
  AudioCacheStatus,
  PlaybackHistoryInfo,
} from '@shared/local-api';
import { invokeLocal } from '@/services/localService';
import { libraryService } from '@/services/libraryService';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

// The last session the native player confirmed loading: the listen that a new load ends.
let loadedSession = 0;
async function loadLocal(
  path: string,
  autoplay: boolean,
  song: SongMetadata | undefined,
  history: Omit<PlaybackHistoryInfo, 'expected_session'>,
): Promise<PlaybackSnapshot> {
  const session = await invokeLocal<number>('audio.beginLoad');
  const info: PlaybackHistoryInfo = { ...history, expected_session: loadedSession };
  let snapshot: PlaybackSnapshot;
  if (path.startsWith('online://')) {
    if (!song?.online || path !== 'online://' + song.online.provider + '/' + song.online.id)
      throw new Error('在线歌曲信息缺失，请重新选择歌曲');
    // A played track joins the library (hidden, like a loved one) so its listens have a song.
    await libraryService.ensureSong(song);
    const settings = useOnlineMusicSettings.getState();
    snapshot = await invokeLocal('audio.online', {
      session,
      track: song.online,
      autoSwitchSource: settings.autoSwitchSource,
      preferDolbyAtmos: settings.preferDolbyAtmos,
      quality: settings.qualityFor(path),
      metadata: song,
      autoplay,
      history: info,
    });
  } else {
    const metadata = await invokeLocal<SongMetadata>('file.metadata', { path });
    snapshot = await invokeLocal(autoplay ? 'audio.play' : 'audio.load', {
      path,
      session,
      duration: metadata.duration,
      metadata,
      history: info,
    });
  }
  loadedSession = snapshot.session_id;
  return snapshot;
}
export const audioService = {
  adoptSession: (session: number) => {
    loadedSession = session;
  },
  prefetch: (path: string): Promise<boolean> => invokeLocal('audio.prefetch', { path }),
  load: (
    path: string,
    metadata: SongMetadata | undefined,
    history: Omit<PlaybackHistoryInfo, 'expected_session'>,
  ): Promise<PlaybackSnapshot> => loadLocal(path, false, metadata, history),
  /**
   * Session-level controls pass the session they act on so a stale call cannot affect newer
   * audio. Omitting it targets whatever is loaded, as the pause before a song switch does.
   */
  pause: (session?: number): Promise<PlaybackSnapshot> => invokeLocal('audio.pause', { session }),
  resume: (session: number): Promise<PlaybackSnapshot> => invokeLocal('audio.resume', { session }),
  seek: (position: number, session: number): Promise<number> =>
    invokeLocal('audio.seek', { position, session }),
  getPlaybackSnapshot: (): Promise<PlaybackSnapshot> => invokeLocal('audio.snapshot'),
  setVolume: (volume: number): Promise<void> => invokeLocal('audio.setVolume', { volume }),
  setVolumeBalance: (enabled: boolean): Promise<void> =>
    invokeLocal('audio.setVolumeBalance', { enabled }),
  /** Answers at once, while the status waits for the folder. */
  getCacheLocation: (): Promise<AudioCacheLocation> => invokeLocal('audioCache.location'),
  getCacheStatus: (): Promise<AudioCacheStatus> => invokeLocal('audioCache.status'),
  setCacheLimit: (limit: AudioCacheLimit): Promise<AudioCacheStatus> =>
    invokeLocal('audioCache.setLimit', { limit }),
  clearCache: (): Promise<AudioCacheStatus> => invokeLocal('audioCache.clear'),
  /** Asks for a folder; cancelling keeps the current one. */
  chooseCacheDirectory: (): Promise<AudioCacheStatus> => invokeLocal('audioCache.chooseDirectory'),
  resetCacheDirectory: (): Promise<AudioCacheStatus> => invokeLocal('audioCache.resetDirectory'),
  getCurrentTime: async (): Promise<number> => (await audioService.getPlaybackSnapshot()).position,
  getLyrics: async (path: string): Promise<LyricsDocument> => {
    if (path.startsWith('online://')) {
      const saved = await onlineMusicService.lyricsOverride(path);
      return parseLyrics({
        rawText: saved?.lyrics_text ?? (await fetchOnlineLyricsText(path)),
        sourcePath: path,
        offsetMs: saved?.lyrics_offset_ms ?? 0,
      });
    }
    const data = await invokeLocal<{
      text: string;
      timed_lines?: BackendTimedLyricsLine[];
      offset_ms: number;
    }>('audio.lyrics', { path });
    return parseLyrics({
      rawText: data.text,
      timedLines: data.timed_lines,
      sourcePath: path,
      offsetMs: data.offset_ms,
    });
  },

  getRawLyrics: async (path: string): Promise<string | null> => {
    if (path.startsWith('online://')) {
      const saved = await onlineMusicService.lyricsOverride(path);
      return saved?.lyrics_text ?? fetchOnlineLyricsText(path);
    }
    return (await invokeLocal<{ text: string }>('audio.lyrics', { path })).text || null;
  },
  listAudioOutputs: (): Promise<AudioOutputInfo[]> => invokeLocal('audio.outputs'),
  getAudioOutput: (): Promise<AudioOutputState> => invokeLocal('audio.output'),
  setAudioOutput: (device: string | null): Promise<void> =>
    invokeLocal('audio.setOutput', { device }),
  setReactiveBackgroundEnabled: (enabled: boolean): Promise<void> =>
    invokeLocal('audio.setReactive', { enabled }),
};
async function fetchOnlineLyricsText(path: string): Promise<string> {
  const url = new URL(path);
  return onlineLyricsText(
    await window.cerise.online.fetchLyrics({
      provider: url.hostname,
      id: decodeURIComponent(url.pathname.slice(1)),
      title: '',
      artist: '',
      album: '',
      duration_ms: 0,
    }),
  );
}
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
