import { listenDesktopEvent } from '@/services/eventService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { getNextIndexFn } from '@/store/actions/queueActions';
import { audioService } from '@/services/audioService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

export function startOnlineAudioPrefetch() {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let lastKey = '';
  const clearCache = () => {
    return onlineMusicService.prefetch(null, 'high');
  };
  const prepare = () => {
    if (disposed) return;
    const player = usePlayerStore.getState();
    if (player.audioLoadingCount > 0) return;
    const queue = useLibraryStore.getState();
    const current = queue.playlist[queue.currentSongIndex];
    const next = queue.playlist[getNextIndexFn(queue, player.repeatMode)];
    const eligible =
      player.mediaKind === 'audio' &&
      player.isAudioLoaded &&
      current?.path === player.metadata?.path;
    const track = eligible ? (next?.online ?? null) : null;
    const quality = track
      ? useOnlineMusicSettings.getState().qualityFor(`online://${track.provider}/${track.id}`)
      : 'high';
    const key = `${revision}:${player.metadata?.path ?? ''}:${next?.path ?? ''}:${quality}`;
    if (key === lastKey) return;
    lastKey = key;
    const version = revision;
    void (async () => {
      if (!eligible || !next?.path) return clearCache();
      if (track) {
        if (!useOnlineMusicSettings.getState().enabled) return clearCache();
        await onlineMusicService.prefetch(
          track,
          quality,
          useOnlineMusicSettings.getState().autoSwitchSource,
        );
      } else {
        await clearCache();
        if (disposed || version !== revision || usePlayerStore.getState().audioLoadingCount > 0)
          return;
        await audioService.prefetch(next.path);
      }
    })().catch(console.error);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(prepare, 0);
  };
  const invalidate = () => {
    revision++;
    schedule();
  };
  const clear = () => {
    void clearCache().catch(console.error);
    invalidate();
  };
  const unsubscribeQueue = useLibraryStore.subscribe((state, previous) => {
    if (
      state.playlist !== previous.playlist ||
      state.currentSongIndex !== previous.currentSongIndex
    )
      invalidate();
  });
  const unsubscribePlayer = usePlayerStore.subscribe((state, previous) => {
    const duration = state.metadata?.duration ?? 0;
    const nearingEnd =
      duration > 0 && duration - state.currentTime <= 30 && duration - previous.currentTime > 30;
    if (state.audioLoadingCount > 0 && previous.audioLoadingCount === 0) lastKey = '';
    if (
      state.metadata?.path !== previous.metadata?.path ||
      state.mediaKind !== previous.mediaKind ||
      state.isAudioLoaded !== previous.isAudioLoaded ||
      state.repeatMode !== previous.repeatMode ||
      state.audioQuality !== previous.audioQuality ||
      nearingEnd ||
      (state.audioLoadingCount > 0 && previous.audioLoadingCount === 0) ||
      (state.audioLoadingCount === 0 && previous.audioLoadingCount > 0)
    ) {
      invalidate();
    }
  });
  const unsubscribeSettings = useOnlineMusicSettings.subscribe((state, previous) => {
    if (
      state.quality !== previous.quality ||
      state.trackQualities !== previous.trackQualities ||
      state.enabled !== previous.enabled ||
      state.provider !== previous.provider ||
      state.autoSwitchSource !== previous.autoSwitchSource
    ) {
      clear();
    }
  });
  let unlisten: (() => void) | undefined;
  void listenDesktopEvent('online-music:account-changed', clear)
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
    void clearCache().catch(console.error);
  };
}
