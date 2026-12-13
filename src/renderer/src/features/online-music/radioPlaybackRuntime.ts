import { useLibraryStore } from '@/store/useLibraryStore';
import { createPlaylistIds } from '@/store/actions/queueActions';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { loadRecommendation } from '@/features/online-music/onlineRecommendationCache';
import { listenDesktopEvent } from '@/services/eventService';

let pending: { sessionId: string; promise: Promise<void> } | null = null;
const workers = new Set<() => void>();

export async function waitForRadioRefill(sessionId: string) {
  if (pending?.sessionId === sessionId) await pending.promise;
}

export function stopRadioPlayback() {
  const context = useLibraryStore.getState().queueContext;
  if (!context?.radio) return;
  const next = { ...context };
  delete next.radio;
  useLibraryStore.getState().setQueueContext(next);
}

export function retryRadioPlayback() {
  const context = useLibraryStore.getState().queueContext;
  if (!context?.radio) return;
  useLibraryStore
    .getState()
    .setQueueContext({ ...context, radio: { ...context.radio, error: undefined, retryAfter: 0 } });
}

export function toggleRadioPlayback() {
  const context = useLibraryStore.getState().queueContext;
  if (!context?.radio) return;
  useLibraryStore.getState().setQueueContext({
    ...context,
    radio: {
      ...context.radio,
      sessionId: crypto.randomUUID(),
      disabled: !context.radio.disabled,
      loading: false,
      error: undefined,
      retryAfter: 0,
    },
  });
}

/** One application-wide worker, so radio keeps going after leaving the home page. */
export function startRadioRuntime() {
  let disposed = false;
  let scheduled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (disposed || scheduled) return;
    scheduled = true;
    void Promise.resolve().then(() => {
      scheduled = false;
      tick();
    });
  };
  const tick = () => {
    if (disposed) return;
    clearTimeout(timer);
    const queue = useLibraryStore.getState();
    const radio = queue.queueContext?.radio;
    if (!radio) return;
    if (!useOnlineMusicSettings.getState().enabled) {
      stopRadioPlayback();
      return;
    }
    if (radio.disabled) return;
    if (pending) return;
    if (
      queue.playlist.slice(queue.currentSongIndex + 1).filter((song) => !song.is_queue_item)
        .length > 3
    )
      return;
    const delay = (radio.retryAfter ?? 0) - Date.now();
    if (delay > 0) {
      timer = setTimeout(schedule, delay);
      return;
    }
    const sessionId = radio.sessionId;
    const promise = Promise.resolve().then(async () => {
      try {
        const tracks = await loadRecommendation(
          `${radio.provider}:${radio.accountId}/radio:${radio.stationId}`,
          () => onlineMusicService.radioNext(radio.provider, radio.stationId),
          false,
          true,
        );
        if (disposed) return;
        useLibraryStore.setState((state) => {
          const context = state.queueContext;
          if (context?.radio?.sessionId !== sessionId) return state;
          const seen = new Set(state.playlist.map((song) => song.path));
          const additions = tracks.flatMap((track) => {
            const path = `online://${track.provider}/${track.id}`;
            if (seen.has(path)) return [];
            seen.add(path);
            return [onlineTrackMetadata(track)];
          });
          const additionIds = additions.length ? createPlaylistIds(additions.length) : [];
          return {
            playlist: additions.length ? [...state.playlist, ...additions] : state.playlist,
            originalPlaylist: additions.length
              ? [...state.originalPlaylist, ...additions]
              : state.originalPlaylist,
            playlistIds: additions.length
              ? [...state.playlistIds, ...additionIds]
              : state.playlistIds,
            originalPlaylistIds: additions.length
              ? [...state.originalPlaylistIds, ...additionIds]
              : state.originalPlaylistIds,
            queueContext: {
              ...context,
              radio: {
                ...context.radio,
                loading: false,
                error: additions.length ? undefined : '平台暂未返回新的歌曲',
                retryAfter: additions.length ? 0 : Date.now() + 60_000,
              },
            },
          };
        });
      } catch (reason) {
        if (!disposed)
          useLibraryStore.setState((state) => {
            const context = state.queueContext;
            if (context?.radio?.sessionId !== sessionId) return state;
            return {
              queueContext: {
                ...context,
                radio: {
                  ...context.radio,
                  loading: false,
                  error: reason instanceof Error ? reason.message : String(reason),
                  retryAfter: Date.now() + 60_000,
                },
              },
            };
          });
      }
    });
    pending = { sessionId, promise };
    useLibraryStore.getState().setQueueContext({
      ...queue.queueContext!,
      radio: { ...radio, loading: true, error: undefined },
    });
    void promise.finally(() => {
      if (pending?.promise === promise) pending = null;
      workers.forEach((refresh) => refresh());
    });
  };
  const unsubscribeQueue = useLibraryStore.subscribe(schedule);
  workers.add(schedule);
  const unsubscribeSettings = useOnlineMusicSettings.subscribe((state, previous) => {
    if (!state.enabled && previous.enabled) stopRadioPlayback();
    schedule();
  });
  const listener = listenDesktopEvent('online-music:account-changed', stopRadioPlayback);
  schedule();
  return () => {
    disposed = true;
    workers.delete(schedule);
    clearTimeout(timer);
    unsubscribeQueue();
    unsubscribeSettings();
    void listener.then((stop) => stop()).catch(console.error);
  };
}
