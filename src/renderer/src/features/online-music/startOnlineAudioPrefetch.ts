import { invokeLocal } from '@/services/localService';
import { playbackHistory } from '@/hooks/playback/playbackLoading';
import type { PlaybackSnapshot, SongMetadata } from '@/types';
import { listenDesktopEvent } from '@/services/eventService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { getNextIndexFn } from '@/store/actions/queueActions';
import { audioService } from '@/services/audioService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

export function startOnlineAudioPrefetch() {
  let disposed = false;
  const syncCrossfade = () => {
    const state = usePlayerStore.getState();
    return invokeLocal('audio.setCrossfade', {
      seconds: state.crossfadeEnabled ? state.crossfadeSeconds : 0,
    });
  };
  void syncCrossfade().catch(console.error);
  type Advancement = PlaybackSnapshot & {
    previous_session: number;
    token: string;
    metadata: SongMetadata;
    queue_index: number;
    transition: { seconds: number };
  };
  let adopting = false;
  let pendingAdvance: Advancement | undefined;
  const reconcileAdvance = async (event: Advancement, verify = false) => {
    if (disposed) return;
    let state = usePlayerStore.getState();
    if (state.audioLoadingCount > 0) {
      pendingAdvance = event;
      return;
    }
    const actual = verify ? { ...event, ...(await audioService.getPlaybackSnapshot()) } : event;
    if (verify && actual.session_id !== event.session_id) return;
    if (disposed) return;
    state = usePlayerStore.getState();
    if (state.audioLoadingCount > 0) {
      pendingAdvance = event;
      return;
    }
    if (actual.session_id < state.playbackSessionId) return;
    audioService.adoptSession(actual.session_id);

    const changed =
      actual.session_id !== state.playbackSessionId || actual.path !== state.metadata?.path;
    if (actual.status === 'idle') {
      state.setPlaybackSnapshot(actual);
      return;
    }
    const song = changed ? actual.metadata : state.metadata;
    if (!song || song.path !== actual.path)
      throw new Error('Native advancement is missing track metadata');
    const queue = useLibraryStore.getState();
    const index =
      queue.playlist[actual.queue_index]?.path === song.path
        ? actual.queue_index
        : queue.playlist.findIndex((item) => item.path === song.path);
    adopting = true;
    try {
      usePlayerStore.getState().setPlaybackSnapshot(actual, song);
      if (changed)
        usePlayerStore
          .getState()
          .setCrossfadeTransition(
            actual.transition.seconds > 0
              ? { sessionId: actual.session_id, seconds: actual.transition.seconds }
              : null,
          );
      if (index >= 0) queue.setCurrentSongIndex(index);
      else if (
        queue.playlist.length &&
        (queue.currentSongIndex < 0 || queue.currentSongIndex >= queue.playlist.length)
      )
        queue.setCurrentSongIndex(
          Math.max(0, Math.min(queue.currentSongIndex, queue.playlist.length - 1)),
        );
    } finally {
      adopting = false;
    }
    void usePlayerStore.getState().requestLyricsForPath(song.path).catch(console.error);
    if (changed) {
      queuedToken = '';
      invalidate();
    }
    if (actual.token)
      await invokeLocal('audio.confirmAdvance', {
        session: actual.session_id,
        token: actual.token,
        history: playbackHistory(
          song,
          usePlayerStore.getState().repeatMode === 'one' ? 'repeat' : 'auto',
        ),
      });
  };
  let queuedToken = '';
  const cancelQueued = () =>
    invokeLocal('audio.queueNext', {
      session: usePlayerStore.getState().playbackSessionId,
      song: null,
      token: '',
    });
  let stopAdvanced: (() => void) | undefined;
  void listenDesktopEvent<Advancement>('audio:advanced', ({ payload }) => {
    void reconcileAdvance(payload).catch(console.error);
  })
    .then((cleanup) => {
      if (disposed) cleanup();
      else stopAdvanced = cleanup;
    })
    .catch(console.error);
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
    const token = `${player.playbackSessionId}:${revision}`;
    if (queuedToken === token) return;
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
      if (disposed || version !== revision) return;
      if (ready) {
        ready = await invokeLocal<boolean>('audio.queueNext', {
          session: player.playbackSessionId,
          token,
          song: next,
          quality,
          autoSwitchSource: useOnlineMusicSettings.getState().autoSwitchSource,
          queue_index: getNextIndexFn(queue, player.repeatMode),
          history: playbackHistory(next, player.repeatMode === 'one' ? 'repeat' : 'auto'),
        });
        if (ready) queuedToken = token;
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
  let resourceKey = '';
  const desiredResource = () => {
    const player = usePlayerStore.getState();
    const queue = useLibraryStore.getState();
    const next = queue.playlist[getNextIndexFn(queue, player.repeatMode)];
    const settings = useOnlineMusicSettings.getState();
    return JSON.stringify([
      player.playbackSessionId,
      player.mediaKind,
      player.isAudioLoaded,
      player.audioLoadingCount > 0,
      queue.playlist[queue.currentSongIndex]?.path,
      player.metadata?.path,
      next?.path,
      next?.unique_id,
      next?.online ? settings.qualityFor(next.path!) : '',
      next?.online ? settings.enabled : true,
      next?.online ? settings.autoSwitchSource : false,
    ]);
  };
  const invalidate = (force = false) => {
    const key = desiredResource();
    if (!force && key === resourceKey) {
      if (!queuedToken) {
        retries = 0;
        lastKey = '';
        schedule();
      }
      return;
    }
    resourceKey = key;
    clearTimeout(retryTimer);
    retries = 0;
    revision++;
    queuedToken = '';
    void cancelQueued().catch(console.error);
    schedule();
  };
  const clear = (force = false) => {
    if (!force && desiredResource() === resourceKey) {
      invalidate();
      return;
    }
    void clearCache().catch(console.error);
    invalidate(true);
  };
  const unsubscribeQueue = useLibraryStore.subscribe((state, previous) => {
    if (adopting) return;
    if (
      state.playlist !== previous.playlist ||
      state.currentSongIndex !== previous.currentSongIndex
    )
      invalidate();
  });
  const unsubscribePlayer = usePlayerStore.subscribe((state, previous) => {
    if (
      state.crossfadeEnabled !== previous.crossfadeEnabled ||
      state.crossfadeSeconds !== previous.crossfadeSeconds
    )
      void syncCrossfade().catch(console.error);
    if (adopting) return;
    if (state.audioLoadingCount === 0 && previous.audioLoadingCount > 0 && pendingAdvance) {
      const event = pendingAdvance;
      pendingAdvance = undefined;
      void reconcileAdvance(event, true).catch(console.error);
    }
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
  let unlistenOutput: (() => void) | undefined;
  void listenDesktopEvent('audio:output-reset', () => invalidate(true))
    .then((cleanup) => {
      if (disposed) cleanup();
      else unlistenOutput = cleanup;
    })
    .catch(console.error);
  let unlisten: (() => void) | undefined;
  void listenDesktopEvent('online-music:account-changed', () => clear(true))
    .then((cleanup) => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    })
    .catch(console.error);
  resourceKey = desiredResource();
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
    stopAdvanced?.();
    void cancelQueued().catch(console.error);
    clearTimeout(timer);
    clearTimeout(retryTimer);
    clearInterval(refresh);
    unsubscribeQueue();
    unsubscribePlayer();
    unsubscribeSettings();
    unlisten?.();
    unlistenOutput?.();
    void clearCache().catch(console.error);
  };
}
