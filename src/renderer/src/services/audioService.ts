import type {
  BackendTimedLyricsLine,
  LyricsDocument,
  PlaybackSnapshot,
  SongMetadata,
} from '@/types';
import { parseLyrics } from '@/utils/lyrics/parseLyrics';
import { invokeLocal } from '@/services/localService';

async function loadLocal(
  path: string,
  autoplay: boolean,
  _metadata?: SongMetadata,
): Promise<PlaybackSnapshot> {
  if (path.includes('://')) throw new Error('在线音乐尚未接入，请选择本地音频文件');
  const session = await invokeLocal<number>('audio.beginLoad');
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
  getRawLyrics: async (path: string): Promise<string | null> =>
    (await invokeLocal<{ text: string }>('audio.lyrics', { path })).text || null,
  listAudioOutputs: (): Promise<AudioOutputInfo[]> => invokeLocal('audio.outputs'),
  getAudioOutput: (): Promise<AudioOutputState> => invokeLocal('audio.output'),
  setAudioOutput: (device: string | null): Promise<void> =>
    invokeLocal('audio.setOutput', { device }),
  setReactiveBackgroundEnabled: (enabled: boolean): Promise<void> =>
    invokeLocal('audio.setReactive', { enabled }),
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
