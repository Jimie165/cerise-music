import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import type { OnlineQuality, OnlineTrack } from '@/features/online-music/types';
import { usePlayerStore } from '@/store/usePlayerStore';

export async function switchCurrentOnlineQuality(
  track: OnlineTrack,
  quality: OnlineQuality,
  preferDolbyAtmos?: boolean,
): Promise<void> {
  const path = `online://${track.provider}/${track.id}`;
  const playback = usePlayerStore.getState();
  if (playback.metadata?.path !== path || !playback.isAudioLoaded) return;
  const snapshot = await onlineMusicService.switchQuality(
    track,
    quality,
    playback.playbackSessionId,
    preferDolbyAtmos,
  );
  const current = usePlayerStore.getState();
  if (
    snapshot &&
    current.metadata?.path === path &&
    current.playbackSessionId === snapshot.session_id
  ) {
    current.setPlaybackSnapshot(snapshot);
  }
}
