import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { loadRecommendation } from '@/features/online-music/onlineRecommendationCache';
import { playbackActions } from '@/hooks/playback/playbackActions';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { MusicProvider } from '@shared/music-catalog';

export function createRadioPlaybackController() {
  let request = 0;
  let busy = false;
  return {
    get busy() {
      return busy;
    },
    cancel() {
      request++;
    },
    async play(provider: MusicProvider, accountId: string, station: { id: string; name: string }) {
      if (busy) return;
      busy = true;
      const id = ++request;
      try {
        await startRadioPlayback(provider, accountId, station, () => request === id);
      } finally {
        busy = false;
      }
    },
  };
}

/** Start a fresh radio session from one upstream batch; the runtime owns subsequent refills. */
export async function startRadioPlayback(
  provider: MusicProvider,
  accountId: string,
  station: { id: string; name: string },
  isCurrent: () => boolean,
) {
  const tracks = await loadRecommendation(
    `${provider}:${accountId}/radio:${station.id}/preview`,
    () => onlineMusicService.stationPreview(provider, station.id),
    false,
    true,
  );
  if (!isCurrent()) return;
  if (!tracks.length) throw new Error('NO_SONGS: 暂无可播放的歌曲');
  const context = {
    type: 'online-music',
    name: station.name,
    id: `${provider}/${station.id}`,
    radio: { sessionId: crypto.randomUUID(), provider, accountId, stationId: station.id },
  };
  usePlayerStore.getState().setRepeatState('off');
  await playbackActions.playList({
    songs: tracks.map(onlineTrackMetadata),
    context,
    options: { restartIfCurrent: true, addToRecent: false },
  });
}
