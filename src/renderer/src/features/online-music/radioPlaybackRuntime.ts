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
    const online = useOnlineMusicSettings.getState().enabled;
    if (!online && radio.provider !== 'personal') {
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
        const songs =
          radio.provider === 'personal'
            ? await (
                await import('@/features/home/personalRadio')
              ).personalRadioNext(
                radio,
                queue.playlist,
                online,
                () =>
                  !disposed &&
                  useLibraryStore.getState().queueContext?.radio?.sessionId === sessionId &&
                  useOnlineMusicSettings.getState().enabled === online,
              )
            : (
                await loadRecommendation(
                  `${radio.provider}:${radio.accountId}/radio:${radio.stationId}`,
                  () => onlineMusicService.radioNext(radio.provider, radio.stationId),
                  false,
                  true,
                )
              ).map(onlineTrackMetadata);
        if (disposed || (online && !useOnlineMusicSettings.getState().enabled)) return;
        useLibraryStore.setState((state) => {
          const context = state.queueContext;
          if (context?.radio?.sessionId !== sessionId) return state;
          // Personal stations check the queue themselves and may repeat songs from long ago.
          const seen = new Set(
            radio.provider === 'personal' ? [] : state.playlist.map((song) => song.path),
          );
          const additions = songs.filter((song) => {
            if (seen.has(song.path)) return false;
            seen.add(song.path);
            return true;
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
                error: additions.length
                  ? undefined
                  : radio.provider === 'personal'
                    ? 'NO_NEW_SONGS: 暂时没有新的推荐歌曲'
                    : 'NO_NEW_SONGS: 平台暂未返回新的歌曲',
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
    if (
      !state.enabled &&
      previous.enabled &&
      useLibraryStore.getState().queueContext?.radio?.provider !== 'personal'
    )
      stopRadioPlayback();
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
