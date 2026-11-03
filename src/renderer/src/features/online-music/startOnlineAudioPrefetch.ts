import { listenDesktopEvent } from '@/services/eventService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { getNextIndexFn } from '@/store/actions/queueActions';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

export function startOnlineAudioPrefetch() {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let lastKey = '';
  const prepare = () => {
    if (disposed) return;
    const player = usePlayerStore.getState();
    if (player.audioLoadingCount > 0) return;
    const queue = useLibraryStore.getState();
    const current = queue.playlist[queue.currentSongIndex];
    const next = queue.playlist[getNextIndexFn(queue, player.repeatMode)];
    const track =
      player.mediaKind === 'audio' &&
      player.isAudioLoaded &&
      current?.path === player.metadata?.path
        ? (next?.online ?? null)
        : null;
    const quality = track
      ? useOnlineMusicSettings.getState().qualityFor(`online://${track.provider}/${track.id}`)
      : 'high';
    const key = `${revision}:${player.metadata?.path ?? ''}:${track?.provider ?? ''}:${track?.id ?? ''}:${quality}`;
    if (key === lastKey) return;
    lastKey = key;
    void onlineMusicService.prefetch(track, quality).catch((error) => {
      if (import.meta.env.DEV) console.debug('Next-track prefetch unavailable', error);
    });
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(prepare, 0);
  };
  const invalidate = () => {
    revision++;
    schedule();
  };
  const unsubscribeQueue = useLibraryStore.subscribe((state, previous) => {
    if (
      state.playlist !== previous.playlist ||
      state.currentSongIndex !== previous.currentSongIndex
    )
      invalidate();
  });
  const unsubscribePlayer = usePlayerStore.subscribe((state, previous) => {
    if (state.audioLoadingCount > 0 && previous.audioLoadingCount === 0) lastKey = '';
    if (
      state.metadata?.path !== previous.metadata?.path ||
      state.mediaKind !== previous.mediaKind ||
      state.isAudioLoaded !== previous.isAudioLoaded ||
      state.repeatMode !== previous.repeatMode ||
      state.audioQuality !== previous.audioQuality ||
      (state.audioLoadingCount === 0 && previous.audioLoadingCount > 0)
    ) {
      schedule();
    }
  });
  const unsubscribeSettings = useOnlineMusicSettings.subscribe((state, previous) => {
    if (
      state.quality !== previous.quality ||
      state.trackQualities !== previous.trackQualities ||
      state.provider !== previous.provider
    ) {
      invalidate();
    }
  });
  let unlisten: (() => void) | undefined;
  void listenDesktopEvent('online-music:account-changed', invalidate)
    .then((cleanup) => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    })
    .catch(console.error);
  schedule();
  return () => {
    disposed = true;
    clearTimeout(timer);
    unsubscribeQueue();
    unsubscribePlayer();
    unsubscribeSettings();
    unlisten?.();
    void onlineMusicService.prefetch(null, 'high').catch(console.error);
  };
}
