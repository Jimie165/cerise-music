import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { onlineLyricsText } from '@/features/library/dialogs/song-edit/onlineLyricsText';
import type {
  BackendTimedLyricsLine,
  LyricsDocument,
  PlaybackSnapshot,
  SongMetadata,
} from '@/types';
import { parseLyrics } from '@/utils/lyrics/parseLyrics';
import { invokeLocal } from '@/services/localService';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

async function loadLocal(
  path: string,
  autoplay: boolean,
  song?: SongMetadata,
): Promise<PlaybackSnapshot> {
  const session = await invokeLocal<number>('audio.beginLoad');
  if (path.startsWith('online://')) {
    if (!song?.online || path !== 'online://' + song.online.provider + '/' + song.online.id)
      throw new Error('在线歌曲信息缺失，请重新选择歌曲');
    return invokeLocal('audio.online', {
      session,
      track: song.online,
      quality: useOnlineMusicSettings.getState().qualityFor(path),
      metadata: song,
      autoplay,
    });
  }
  const metadata = await invokeLocal<SongMetadata>('file.metadata', { path });
  return invokeLocal(autoplay ? 'audio.play' : 'audio.load', {
    path,
    session,
    duration: metadata.duration,
    metadata,
  });
}
export const audioService = {
  play: (path: string, metadata?: SongMetadata): Promise<PlaybackSnapshot> =>
    loadLocal(path, true, metadata),
  load: (path: string, metadata?: SongMetadata): Promise<PlaybackSnapshot> =>
    loadLocal(path, false, metadata),
  pause: (): Promise<PlaybackSnapshot> => invokeLocal('audio.pause'),
  resume: (): Promise<PlaybackSnapshot> => invokeLocal('audio.resume'),
  stop: (): Promise<PlaybackSnapshot> => invokeLocal('audio.stop'),
  seek: (position: number): Promise<number> => invokeLocal('audio.seek', { position }),
  getPlaybackSnapshot: (): Promise<PlaybackSnapshot> => invokeLocal('audio.snapshot'),
  setVolume: (volume: number): Promise<void> => invokeLocal('audio.setVolume', { volume }),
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
