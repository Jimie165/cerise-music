import { useLibraryStore } from '@/store/useLibraryStore';
import { createPlaylistIds, type QueueStateSlice } from '@/store/actions/queueActions';
import type { loadRadioSkipRule } from '@/features/home/personalRadio';
import { historyContext } from '@/utils/historyContext';
import type { ListenUpdate } from '@/services/historyService';
import type { SongMetadata } from '@/types';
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

type RadioOrder = { before: string[]; after: string[] };
const FRESH_RADIO_TRACKS = 10;

// Only undo our own ordering. A manual edit or shuffle supersedes it.
function orderRadioSongs(
  queue: QueueStateSlice,
  previous: RadioOrder | undefined,
  avoid: ((song: SongMetadata) => boolean) | undefined,
) {
  const ids = queue.playlistIds;
  const before =
    previous && previous.after.every((id, i) => ids[i] === id)
      ? [...previous.before, ...ids.slice(previous.after.length)]
      : ids;
  if (!avoid && before === ids) return;
  const rank = new Map(before.map((id, i) => [id, i]));
  const slots: number[] = [];
  for (let i = queue.currentSongIndex + 1; i < queue.playlist.length; i++) {
    const song = queue.playlist[i];
    if (song.is_queue_item || song.is_played_queue_item) continue;
    slots.push(i);
  }
  const priority = slots.map((i) => ({
    i,
    deferred: Number(!!avoid?.(queue.playlist[i])),
    rank: rank.get(ids[i])!,
  }));
  priority.sort((a, b) => a.deferred - b.deferred || a.rank - b.rank);
  if (priority.every(({ i }, index) => slots[index] === i)) return;
  const playlist = queue.playlist.slice();
  const playlistIds = queue.playlistIds.slice();
  priority.forEach(({ i: from }, index) => {
    playlist[slots[index]] = queue.playlist[from];
    playlistIds[slots[index]] = queue.playlistIds[from];
  });
  return { before, playlist, playlistIds };
}

/** One application-wide worker, so radio keeps going after leaving the home page. */
export function startRadioRuntime() {
  let disposed = false;
  let scheduled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let feedbackSession: string | undefined;
  let lastSkip: SongMetadata | undefined;
  let skipRule: ReturnType<typeof loadRadioSkipRule> | undefined;
  let order: RadioOrder | undefined;
  let avoid: ((song: SongMetadata) => boolean) | undefined;
  let freshRemaining = 0;
  const reorder = (queue: QueueStateSlice) => {
    const result = orderRadioSongs(queue, order, avoid);
    if (!result) return;
    const { before, playlist, playlistIds } = result;
    order = avoid ? { before, after: playlistIds } : undefined;
    return { playlist, playlistIds };
  };
  const applyPreference = (preference: typeof avoid) => {
    avoid = preference;
    const reordered = reorder(useLibraryStore.getState());
    if (reordered) useLibraryStore.setState(() => reordered);
  };
  const breakStreak = () => {
    lastSkip = undefined;
    skipRule = undefined;
  };
  const resetFeedback = () => {
    breakStreak();
    freshRemaining = 0;
    avoid = undefined;
    if (order && useLibraryStore.getState().queueContext?.radio?.sessionId === feedbackSession)
      applyPreference(undefined);
    order = undefined;
  };
  const feedback = listenDesktopEvent<ListenUpdate>('history:listen-updated', ({ payload }) => {
    const queue = useLibraryStore.getState();
    const context = queue.queueContext;
    const radio = context?.radio;
    if (
      radio?.provider !== 'personal' ||
      radio.disabled ||
      !payload.recommendation_ref ||
      payload.recommendation_ref !== historyContext(context).context_ref
    )
      return;
    if (feedbackSession !== radio.sessionId) {
      resetFeedback();
      feedbackSession = radio.sessionId;
    }
    // A counted checkpoint and a final outcome can both arrive for the same play.
    // Only the latter spends a slot. Use the pre-switch history to identify deferred songs.
    if (freshRemaining && payload.end_reason !== null) {
      const completed =
        payload.end_reason === 'completed' &&
        queue.playlist.find((s) => s.path === payload.media_path);
      freshRemaining--;
      if (!freshRemaining || (completed && avoid?.(completed))) {
        resetFeedback();
        return;
      }
    }
    if (!payload.skipped) {
      if (freshRemaining) breakStreak();
      else resetFeedback();
      return;
    }
    const song = queue.playlist.find((s) => s.path === payload.media_path);
    if (!song) return;
    const previous = lastSkip;
    lastSkip = song;
    if (!previous) return;
    // Counted plays reset the streak, so one history read covers all consecutive skips.
    const request = (skipRule ??= import('@/features/home/personalRadio').then(
      ({ loadRadioSkipRule }) =>
        loadRadioSkipRule(queue.playlist, radio.mode === 'artist' ? radio.artist : undefined),
    ));
    void request
      .then((rule) => {
        const active = useLibraryStore.getState().queueContext?.radio;
        if (
          disposed ||
          skipRule !== request ||
          lastSkip !== song ||
          active?.sessionId !== radio.sessionId ||
          active.disabled
        )
          return;
        const preference = rule(previous, song);
        if (!preference && freshRemaining) return;
        freshRemaining = preference?.kind === 'fresh' ? FRESH_RADIO_TRACKS : 0;
        applyPreference(preference?.avoid);
      })
      .catch((error) => {
        if (skipRule !== request || disposed) return;
        resetFeedback();
        console.warn('电台收听记录读取失败', error);
      });
  });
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
    if (radio?.sessionId !== feedbackSession) resetFeedback();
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
                (song) => avoid?.(song) ?? false,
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
          const playlist = additions.length ? [...state.playlist, ...additions] : state.playlist;
          const playlistIds = additions.length
            ? [...state.playlistIds, ...additionIds]
            : state.playlistIds;
          return {
            playlist,
            playlistIds,
            ...(avoid && additions.length && radio.provider === 'personal'
              ? reorder({ ...state, playlist, playlistIds })
              : undefined),
            originalPlaylist: additions.length
              ? [...state.originalPlaylist, ...additions]
              : state.originalPlaylist,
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
  window.addEventListener('cerise:history-changed', resetFeedback);
  schedule();
  return () => {
    disposed = true;
    workers.delete(schedule);
    clearTimeout(timer);
    unsubscribeQueue();
    unsubscribeSettings();
    window.removeEventListener('cerise:history-changed', resetFeedback);
    void feedback.then((stop) => stop()).catch(console.error);
    void listener.then((stop) => stop()).catch(console.error);
  };
}
