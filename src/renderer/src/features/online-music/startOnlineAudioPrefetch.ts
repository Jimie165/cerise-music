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
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  let localPreparedFor = '';
  let revision = 0;
  let lastKey = '';
  const clearCache = () => {
    localPreparedFor = '';
    return onlineMusicService.prefetch(null, 'high');
  };
  const retry = (version: number, path: string) => {
    if (disposed || version !== revision) return;
    if (retries >= 3) {
      console.warn('下一首预取尚未就绪，等待下次检查', { path });
      return;
    }
    retries++;
    retryTimer = setTimeout(() => {
      if (disposed || version !== revision) return;
      lastKey = '';
      schedule();
    }, 2000);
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
      let ready: boolean;
      if (track) {
        if (!useOnlineMusicSettings.getState().enabled) return clearCache();
        ready = await onlineMusicService.prefetch(
          track,
          quality,
          useOnlineMusicSettings.getState().autoSwitchSource,
        );
      } else {
        const localKey = `${player.playbackSessionId}:${next.path}`;
        if (localPreparedFor !== localKey) {
          await clearCache();
          if (disposed || version !== revision) return;
          localPreparedFor = localKey;
        }
        if (disposed || version !== revision || usePlayerStore.getState().audioLoadingCount > 0)
          return;
        ready = await audioService.prefetch(next.path);
      }
      if (!ready) retry(version, next.path);
    })().catch((error: unknown) => {
      if (disposed || version !== revision) return;
      console.warn('下一首预取失败', { path: next?.path, error });
      if (next?.path) retry(version, next.path);
    });
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(prepare, 0);
  };
  const invalidate = () => {
    clearTimeout(retryTimer);
    retries = 0;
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
  // Reconcile long tracks and failures after the one-shot near-end notification.
  const refresh = setInterval(() => {
    const player = usePlayerStore.getState();
    const queue = useLibraryStore.getState();
    if (
      useOnlineMusicSettings.getState().enabled &&
      queue.playlist[getNextIndexFn(queue, player.repeatMode)]?.online
    )
      invalidate();
  }, 60_000);
  return () => {
    disposed = true;
    clearTimeout(timer);
    clearTimeout(retryTimer);
    clearInterval(refresh);
    unsubscribeQueue();
    unsubscribePlayer();
    unsubscribeSettings();
    unlisten?.();
    void clearCache().catch(console.error);
  };
}
