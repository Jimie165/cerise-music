import { listenDesktopEvent } from '@/services/eventService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { getNextIndexFn, getPreviousIndexFn } from '@/store/actions/queueActions';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

export function startOnlineAudioPrefetch() {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let lastKey = '';
  let cacheCleared = false;
  const clearCache = () => {
    if (cacheCleared) return;
    cacheCleared = true;
    void onlineMusicService.prefetch(null, 'high').catch((error) => {
      cacheCleared = false;
      console.error(error);
    });
  };
  const prepare = () => {
    if (disposed) return;
    const player = usePlayerStore.getState();
    if (player.audioLoadingCount > 0) return;
    const queue = useLibraryStore.getState();
    const current = queue.playlist[queue.currentSongIndex];
    const next = queue.playlist[getNextIndexFn(queue, player.repeatMode)];
    const previous = queue.playlist[getPreviousIndexFn(queue, player.repeatMode)];
    const eligible =
      useOnlineMusicSettings.getState().enabled &&
      player.mediaKind === 'audio' &&
      player.isAudioLoaded &&
      current?.path === player.metadata?.path;
    const track = eligible ? (next?.online ?? null) : null;
    const quality = track
      ? useOnlineMusicSettings.getState().qualityFor(`online://${track.provider}/${track.id}`)
      : 'high';
    const key = `${revision}:${player.metadata?.path ?? ''}:${track?.provider ?? ''}:${track?.id ?? ''}:${quality}`;
    if (key === lastKey) return;
    lastKey = key;
    const version = revision;
    void (async () => {
      if (!eligible || (!track && !previous?.online)) return clearCache();
      const nearby = [track, previous?.path !== current?.path ? previous?.online : null];
      for (const candidate of nearby) {
        if (disposed || version !== revision || usePlayerStore.getState().audioLoadingCount > 0)
          return;
        const active = usePlayerStore.getState();
        const queueNow = useLibraryStore.getState();
        if (
          !useOnlineMusicSettings.getState().enabled ||
          active.mediaKind !== 'audio' ||
          !active.isAudioLoaded ||
          queueNow.playlist[queueNow.currentSongIndex]?.path !== active.metadata?.path
        )
          return;
        if (!candidate) continue;
        try {
          cacheCleared = false;
          await onlineMusicService.prefetch(
            candidate,
            useOnlineMusicSettings
              .getState()
              .qualityFor(`online://${candidate.provider}/${candidate.id}`),
          );
        } catch (error) {
          if (import.meta.env.DEV) console.debug('Nearby-track prefetch unavailable', error);
        }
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
    clearCache();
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
    if (state.audioLoadingCount > 0 && previous.audioLoadingCount === 0) lastKey = '';
    if (
      state.metadata?.path !== previous.metadata?.path ||
      state.mediaKind !== previous.mediaKind ||
      state.isAudioLoaded !== previous.isAudioLoaded ||
      state.repeatMode !== previous.repeatMode ||
      state.audioQuality !== previous.audioQuality ||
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
      state.provider !== previous.provider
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
    clearCache();
  };
}
