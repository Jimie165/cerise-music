import { invokeLocal } from '@/services/localService';
import { playbackHistory } from '@/hooks/playback/playbackLoading';
import type { PlaybackSnapshot, SongMetadata } from '@/types';
import { listenDesktopEvent } from '@/services/eventService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { NearbyTrack, PreparedAudio } from '@shared/local-api';
import { getNextIndexFn, getPreviousIndexFn } from '@/store/actions/queueActions';
import { audioService } from '@/services/audioService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { preparedAudioQuality } from '@/features/online-music/preparedAudioQuality';

export function startOnlineAudioPrefetch() {
  let disposed = false;
  const syncCrossfade = async () => {
    const state = usePlayerStore.getState();
    await invokeLocal('audio.setAutoMix', {
      enabled: state.autoMixEnabled ?? false,
      mode: state.autoMixMode,
    });
    return invokeLocal('audio.setCrossfade', {
      seconds: state.crossfadeEnabled ? state.crossfadeSeconds : 0,
    });
  };
  void syncCrossfade().catch(console.error);
  void invokeLocal('audioCache.setLimit', {
    limit: useOnlineMusicSettings.getState().cacheLimit,
  }).catch(console.error);
  type Advancement = PlaybackSnapshot & {
    previous_session: number;
    token: string;
    metadata: SongMetadata;
    queue_index: number;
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
  const readinessDelays = [100, 300, 1000];
  let readinessChecks = 0;
  let retries = 0;
  let localPreparedFor = '';
  let revision = 0;
  let lastKey = '';
  const clearCache = () => {
    localPreparedFor = '';
    return onlineMusicService.prefetch(null, 'high');
  };
  const retry = (version: number, path: string, preparing = false) => {
    if (disposed || version !== revision) return;
    // While the decoder is preparing, online prefetch reuses the cached stream.
    // A failed request or queue adoption may need to open a new stream.
    const delay = preparing ? readinessDelays[readinessChecks] : undefined;
    if (delay !== undefined) {
      readinessChecks++;
    } else if (retries >= 3) {
      console.warn('下一首预取尚未就绪，等待下次检查', { path });
      return;
    } else {
      retries++;
    }
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      if (disposed || version !== revision) return;
      lastKey = '';
      schedule();
    }, delay ?? 2000);
  };
  let warmKey = '';
  const warm = () => {
    const player = usePlayerStore.getState();
    if (player.audioLoadingCount > 0) return;
    const queue = useLibraryStore.getState();
    const settings = useOnlineMusicSettings.getState();
    const current = queue.playlist[queue.currentSongIndex];
    const targets: NearbyTrack[] = [];
    const mode = player.repeatMode === 'one' ? 'off' : player.repeatMode;
    const next = getNextIndexFn(queue, mode);
    const primary = queue.playlist[getNextIndexFn(queue, player.repeatMode)];
    if (
      settings.enabled &&
      player.mediaKind === 'audio' &&
      player.isAudioLoaded &&
      current?.path === player.metadata?.path
    ) {
      const second =
        next < 0 ? -1 : getNextIndexFn({ playlist: queue.playlist, currentSongIndex: next }, mode);
      const previous = getPreviousIndexFn(queue, mode);
      const paths = new Set([current?.path, primary?.path]);
      // The native queue owns the automatic successor. Repeat-one has a separate manual successor.
      for (const index of [next, previous, second]) {
        const song = queue.playlist[index];
        if (!song?.online || !song.path || paths.has(song.path)) continue;
        paths.add(song.path);
        targets.push({ track: song.online, quality: settings.qualityFor(song.path) });
      }
    }
    const args = {
      targets,
      autoSwitchSource: settings.autoSwitchSource,
      preferDolbyAtmos: settings.preferDolbyAtmos,
    };
    const key = JSON.stringify([
      player.playbackSessionId,
      primary?.path,
      ...targets.map(({ track, quality }) => [track.provider, track.id, quality]),
      args.autoSwitchSource,
      args.preferDolbyAtmos,
    ]);
    if (key === warmKey) return;
    warmKey = key;
    void invokeLocal('audio.warm', args).catch(console.error);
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
    const settings = useOnlineMusicSettings.getState();
    const quality = track ? settings.qualityFor(`online://${track.provider}/${track.id}`) : 'high';
    const token = `${player.playbackSessionId}:${revision}`;
    if (queuedToken === token) return warm();
    const key = `${revision}:${player.metadata?.path ?? ''}:${next?.path ?? ''}:${quality}`;
    if (key === lastKey) return;
    lastKey = key;
    const version = revision;
    void (async () => {
      if (!eligible || !next?.path) {
        warm();
        return clearCache();
      }
      let ready: boolean;
      if (track) {
        if (!settings.enabled) {
          warm();
          return clearCache();
        }
        ready = await onlineMusicService.prefetch(
          track,
          quality,
          settings.autoSwitchSource,
          settings.preferDolbyAtmos,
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
      warm();
      if (!ready) return retry(version, next.path, true);
      const queued = await invokeLocal<boolean>('audio.queueNext', {
        session: player.playbackSessionId,
        token,
        song: next,
        quality,
        autoSwitchSource: settings.autoSwitchSource,
        preferDolbyAtmos: settings.preferDolbyAtmos,
        queue_index: getNextIndexFn(queue, player.repeatMode),
        history: playbackHistory(next, player.repeatMode === 'one' ? 'repeat' : 'auto'),
      });
      if (disposed || version !== revision) return;
      if (queued) queuedToken = token;
      else retry(version, next.path);
    })().catch((error: unknown) => {
      if (disposed || version !== revision) return;
      warm();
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
      next?.online ? settings.preferDolbyAtmos : false,
    ]);
  };
  const invalidate = (force = false) => {
    const key = desiredResource();
    if (!force && key === resourceKey) {
      if (queuedToken) warm();
      if (!queuedToken) {
        readinessChecks = 0;
        retries = 0;
        lastKey = '';
        schedule();
      }
      return;
    }
    resourceKey = key;
    clearTimeout(retryTimer);
    readinessChecks = 0;
    retries = 0;
    revision++;
    warmKey = '';
    queuedToken = '';
    void cancelQueued().catch(console.error);
    schedule();
  };
  const clear = (force = false) => {
    if (force) void invokeLocal('audio.warm', { targets: [] }).catch(console.error);
    if (!force && desiredResource() === resourceKey) {
      invalidate();
      return;
    }
    preparedAudioQuality.clear();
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
    const enabledTransition =
      (state.crossfadeEnabled && !previous.crossfadeEnabled) ||
      (state.autoMixEnabled && !previous.autoMixEnabled);
    if (
      state.crossfadeEnabled !== previous.crossfadeEnabled ||
      state.autoMixEnabled !== previous.autoMixEnabled ||
      state.autoMixMode !== previous.autoMixMode ||
      state.crossfadeSeconds !== previous.crossfadeSeconds
    ) {
      void syncCrossfade()
        .then(() => {
          if (enabledTransition && !disposed) invalidate();
        })
        .catch(console.error);
    }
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
      invalidate(state.audioQuality !== previous.audioQuality);
    }
  });
  const unsubscribeSettings = useOnlineMusicSettings.subscribe((state, previous) => {
    if (
      state.quality !== previous.quality ||
      state.trackQualities !== previous.trackQualities ||
      state.enabled !== previous.enabled ||
      state.provider !== previous.provider ||
      state.autoSwitchSource !== previous.autoSwitchSource ||
      state.preferDolbyAtmos !== previous.preferDolbyAtmos
    ) {
      clear();
    }
  });
  let unlistenPrepared: (() => void) | undefined;
  void listenDesktopEvent<PreparedAudio>('audio:prepared', ({ payload }) => {
    preparedAudioQuality.set(payload.path, payload.quality);
  })
    .then((cleanup) => {
      if (disposed) cleanup();
      else unlistenPrepared = cleanup;
    })
    .catch(console.error);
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
    void invokeLocal('audio.warm', { targets: [] }).catch(console.error);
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
    unlistenPrepared?.();
    void clearCache().catch(console.error);
  };
}
