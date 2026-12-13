import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import {
  createPlaylistIds,
  getManualNextIndexFn,
  getPreviousIndexFn,
  shuffledSongs,
  withoutQueueMetadata,
} from '@/store/actions/queueActions';
import { audioService } from '@/services/audioService';
import type { RecentItem, SongMetadata } from '@/types';
import { onlineTrackItem } from '@/features/online-music/onlineMusicService';
import type { QueueContext } from '@/utils/historyContext';
import { playlistSnapshotItem } from '@/utils/recentCollections';
import { waitForRadioRefill } from '@/features/online-music/radioPlaybackRuntime';
import type { PlaybackTrigger } from '@shared/local-api';
import {
  applyQueueItemPlayback,
  clearFailedAudioPaths,
  currentAudioLoadRequest,
  handlePlaybackFailure,
  isActiveTransition,
  isPlaybackTransitionRunning,
  loadAudio,
  runPlaybackTransition,
} from '@/hooks/playback/playbackLoading';

export interface PlayOptions {
  restartIfCurrent?: boolean;
  addToRecent?: boolean;
  disableShuffle?: boolean;
  recentItem?: RecentItem;
}

interface PlaySongParams {
  song: SongMetadata;
  index: number;
  playlist?: SongMetadata[];
  options?: PlayOptions;
  context?: QueueContext;
  loadQueue?: (isCurrent: () => boolean) => Promise<SongMetadata[]>;
}

interface PlayListParams {
  songs: SongMetadata[];
  startIndex?: number;
  shuffle?: boolean;
  options?: PlayOptions;
  context?: QueueContext;
}

interface ShufflePlayParams {
  songs: SongMetadata[];
  options?: PlayOptions;
  context?: QueueContext;
  recordSelectedSong?: boolean;
}

interface PlayQueueParams {
  song: SongMetadata;
  index: number;
  restartIfCurrent?: boolean;
}

type PlayerState = ReturnType<typeof usePlayerStore.getState>;

let pendingQueueRefill: { context: QueueContext; promise: Promise<void> } | undefined;

function queueRefillAtEnd() {
  const { playlist, currentSongIndex, queueContext } = useLibraryStore.getState();
  if (currentSongIndex === playlist.length - 1 && pendingQueueRefill?.context === queueContext)
    return pendingQueueRefill.promise;
}

function recentSong(song: SongMetadata, path: string): RecentItem {
  if (song.online) return onlineTrackItem(song.online);
  return {
    id: path,
    path,
    type: 'file',
    title: song.title,
    description: song.artist,
    artist: song.artist,
    album: song.album,
    cover_path: song.cover_path,
    isLibraryItem: song.id !== undefined,
    lastPlayed: Date.now(),
  };
}

const isSameSong = (a: SongMetadata | null, b: SongMetadata) => {
  if (!a) return false;
  return (
    (a.id !== undefined && b.id !== undefined && a.id === b.id) ||
    (a.path && b.path && a.path === b.path)
  );
};

/** Reloading the loaded song: first load after launch, resuming mid-song, or starting over. */
function reloadTrigger(state: PlayerState): PlaybackTrigger {
  if (state.playbackSessionId === 0) return 'restore';
  return (state.audioRetryPosition ?? state.currentTime) > 0 ? 'reload' : 'select';
}

/** Resumes the loaded song, or loads it again from where it stopped. */
function resumeOrReload(state: PlayerState, song: SongMetadata, path: string) {
  return state.isAudioLoaded
    ? audioService.resume(state.playbackSessionId)
    : loadAudio(
        path,
        song,
        reloadTrigger(state),
        true,
        state.audioRetryPosition ?? state.currentTime,
      );
}

async function restorePlayback(song: SongMetadata) {
  if (!song.path || usePlayerStore.getState().metadata) return;

  // Load the saved selection paused so native can publish it to SMTC at startup.
  const loading = loadAudio(song.path, song, 'restore', false);
  const requestId = currentAudioLoadRequest();
  try {
    const snapshot = await loading;
    if (requestId === currentAudioLoadRequest())
      usePlayerStore.getState().setPlaybackSnapshot(snapshot);
  } catch (error) {
    // Keep the selection so a failed startup load can be retried from the play button.
    if (requestId === currentAudioLoadRequest())
      console.warn('Failed to restore current audio', error);
  }
}

async function retryPendingPlayback() {
  const state = usePlayerStore.getState();
  const pending = state.pendingQueuePlayback;
  if (!pending) return false;
  const song = useLibraryStore.getState().playlist[pending.index];
  if (
    state.mediaKind !== 'audio' ||
    state.playbackSessionId !== pending.sessionId ||
    song?.path !== pending.song.path
  ) {
    usePlayerStore.setState({ pendingQueuePlayback: null });
    return false;
  }
  await runPlaybackTransition(async (transitionId) => {
    await applyQueueItemPlayback(song, pending.index, transitionId, 'select', true, true);
  });
  return true;
}

async function togglePlayback() {
  if (usePlayerStore.getState().audioLoadingCount > 0) {
    usePlayerStore.setState((state) => ({ isPlaying: !state.isPlaying }));
    return;
  }
  if (await retryPendingPlayback()) return;
  const state = usePlayerStore.getState();
  const metadata = state.metadata;
  if (!metadata?.path) return;

  try {
    const snapshot = state.isPlaying
      ? await audioService.pause(state.playbackSessionId)
      : await resumeOrReload(state, metadata, metadata.path);
    state.setMediaKind('audio');
    state.setPlaybackSnapshot(snapshot);
  } catch (error) {
    console.error('Toggle play failed', error);
    await handlePlaybackFailure(error, metadata);
  }
}

async function pausePlayback() {
  if (usePlayerStore.getState().audioLoadingCount > 0) {
    usePlayerStore.setState({ isPlaying: false });
    return;
  }
  const snapshot = await audioService.pause(usePlayerStore.getState().playbackSessionId);
  usePlayerStore.getState().setPlaybackSnapshot(snapshot);
}

async function resumePlayback() {
  if (usePlayerStore.getState().audioLoadingCount > 0) {
    usePlayerStore.setState({ isPlaying: true });
    return;
  }
  if (await retryPendingPlayback()) return;
  const state = usePlayerStore.getState();
  const metadata = state.metadata;
  if (!metadata?.path) return;

  try {
    const snapshot = await resumeOrReload(state, metadata, metadata.path);
    state.setMediaKind('audio');
    state.setPlaybackSnapshot(snapshot);
  } catch (error) {
    await handlePlaybackFailure(error, metadata);
  }
}

function toggleShuffle() {
  const enable = !usePlayerStore.getState().isShuffling;
  usePlayerStore.getState().toggleShuffle();
  useLibraryStore.getState().toggleShuffleList(enable);
}

async function playSongInternal(
  { song, index, playlist, options, context }: PlaySongParams,
  transitionId: number,
) {
  usePlayerStore.setState({ pendingQueuePlayback: null });
  if (!song.path) return;

  const { metadata, isAudioLoaded, isShuffling, playbackSessionId } = usePlayerStore.getState();
  const isCurrent = isSameSong(metadata, song);

  if (isCurrent && !options?.restartIfCurrent) {
    await togglePlayback();
    return;
  }

  try {
    if (isCurrent && options?.restartIfCurrent && isAudioLoaded) {
      const actualTime = await audioService.seek(0, playbackSessionId);
      if (!isActiveTransition(transitionId)) return;
      usePlayerStore.getState().setPlaybackTime(actualTime);
    }

    if (playlist && playlist.length > 0) {
      const library = useLibraryStore.getState();
      // A new queue without a context must not inherit the previous queue's source.
      if (options?.disableShuffle) {
        usePlayerStore.getState().setShuffleState(false);
        library.setPlaylist(playlist, context ?? null);
        library.setCurrentSongIndex(index);
        library.toggleShuffleList(false);
      } else {
        library.setPlaylist(playlist, context ?? null);
        library.setCurrentSongIndex(index);
        if (isShuffling) library.toggleShuffleList(true);
      }
    }

    const snapshot = await loadAudio(song.path, song, 'select');
    if (!isActiveTransition(transitionId)) return;

    usePlayerStore.getState().setPlaybackSnapshot(snapshot, song);

    if (options?.addToRecent !== false) {
      const recentItem = options?.recentItem;
      // A song entry for an online track must carry the track itself to be replayable.
      useLibraryStore
        .getState()
        .addToRecent(
          song.online && recentItem?.type === 'file'
            ? { ...onlineTrackItem(song.online), lastPlayed: recentItem.lastPlayed }
            : (recentItem ?? recentSong(song, song.path)),
        );
    }
  } catch (error) {
    if (
      !isActiveTransition(transitionId) ||
      usePlayerStore.getState().playbackSessionId !== playbackSessionId
    )
      return;
    console.error('Play failed', error);
    await handlePlaybackFailure(error, song);
  }
}

async function playSong(params: PlaySongParams) {
  const { loadQueue, playlist } = params;
  // Each refill belongs to one playback selection, including repeated selections from the same source.
  const context = loadQueue && params.context ? { ...params.context } : params.context;
  await runPlaybackTransition(async (transitionId) => {
    await playSongInternal(
      { ...params, ...(context && { context }), song: withoutQueueMetadata(params.song) },
      transitionId,
    );
  }, !isSameSong(usePlayerStore.getState().metadata, params.song));
  if (!loadQueue || !context || !playlist) return;
  const isCurrent = () => useLibraryStore.getState().queueContext === context;
  if (!isCurrent()) return;
  const refill = async () => {
    const complete = await loadQueue(isCurrent);
    if (!isCurrent()) return;
    const loaded = new Map<string, number>();
    for (const { path } of playlist) {
      if (path) loaded.set(path, (loaded.get(path) ?? 0) + 1);
    }
    const additions = complete.filter((song) => {
      if (!song.path) return false;
      const count = loaded.get(song.path) ?? 0;
      if (!count) return true;
      loaded.set(song.path, count - 1);
      return false;
    });
    if (!additions.length) return;
    const additionIds = createPlaylistIds(additions.length);
    const additionEntries = additions.map((song, idx) => ({ song, id: additionIds[idx] }));
    const orderedAdditions = usePlayerStore.getState().isShuffling
      ? shuffledSongs(additionEntries)
      : additionEntries;
    const state = useLibraryStore.getState();
    useLibraryStore.setState({
      playlist: [...state.playlist, ...orderedAdditions.map((entry) => entry.song)],
      originalPlaylist: [...state.originalPlaylist, ...additions],
      playlistIds: [...state.playlistIds, ...orderedAdditions.map((entry) => entry.id)],
      originalPlaylistIds: [...state.originalPlaylistIds, ...additionIds],
    });
  };
  const request = refill();
  const pending = { context, promise: request.catch(() => {}) };
  pendingQueueRefill = pending;
  try {
    await request;
  } catch (error) {
    if (isCurrent()) throw error;
  } finally {
    if (pendingQueueRefill === pending) pendingQueueRefill = undefined;
  }
}

async function shufflePlay({ songs, options, context, recordSelectedSong }: ShufflePlayParams) {
  if (songs.length === 0) return;
  const randomIndex = Math.floor(Math.random() * songs.length);
  const song = songs[randomIndex];
  if (!song?.path) return;

  const player = usePlayerStore.getState();
  if (player.repeatMode === 'one') {
    player.setRepeatState('off');
  }

  const library = useLibraryStore.getState();
  library.setPlaylist(songs, context ?? null);
  library.setCurrentSongIndex(randomIndex);
  library.toggleShuffleList(true);
  player.setShuffleState(true);

  await playSong({
    song,
    index: 0,
    options: {
      ...options,
      restartIfCurrent: true,
      recentItem:
        options?.recentItem ??
        (recordSelectedSong || options?.addToRecent === false
          ? undefined
          : playlistSnapshotItem(songs, context)),
    },
    context,
  });
}

async function playList({
  songs,
  startIndex = 0,
  shuffle = false,
  options,
  context,
}: PlayListParams) {
  if (songs.length === 0) return;
  if (shuffle) {
    await shufflePlay({ songs, options, context });
    return;
  }

  const song = songs[startIndex];
  if (!song?.path) return;

  usePlayerStore.getState().setShuffleState(false);

  await playSong({
    song,
    index: startIndex,
    playlist: songs,
    options: {
      restartIfCurrent: true,
      ...options,
      disableShuffle: true,
      recentItem:
        options?.addToRecent === false
          ? undefined
          : (options?.recentItem ?? playlistSnapshotItem(songs, context)),
    },
    context,
  });
}

async function playQueueItem({ song, index, restartIfCurrent = false }: PlayQueueParams) {
  await runPlaybackTransition(async (transitionId) => {
    usePlayerStore.setState({ pendingQueuePlayback: null });
    if (index === useLibraryStore.getState().currentSongIndex && !restartIfCurrent) {
      await togglePlayback();
      return;
    }
    await applyQueueItemPlayback(song, index, transitionId, 'select');
  }, !isSameSong(usePlayerStore.getState().metadata, song));
}

async function seek(time: number) {
  const state = usePlayerStore.getState();
  const metadata = state.metadata;
  if (!metadata?.path || !Number.isFinite(time)) return state.currentTime;
  const target = Math.max(0, metadata.duration > 0 ? Math.min(time, metadata.duration) : time);
  usePlayerStore.setState({
    pendingAudioSeek: target,
    currentTime: target,
    isSeeking: true,
    ...(state.audioLoadingCount > 0 ? { audioRetryPosition: target } : {}),
  });
  if (state.audioLoadingCount > 0 || state.audioSeekInFlight) return target;

  if (!state.isAudioLoaded) {
    try {
      const snapshot = await loadAudio(metadata.path, metadata, 'reload', state.isPlaying, target);
      usePlayerStore.getState().setPlaybackSnapshot(snapshot);
      return usePlayerStore.getState().currentTime;
    } catch (error) {
      await handlePlaybackFailure(error, metadata);
      return usePlayerStore.getState().currentTime;
    }
  }

  const seekSession = state.playbackSessionId;
  const loadRequest = currentAudioLoadRequest();
  const isCurrent = () =>
    currentAudioLoadRequest() === loadRequest &&
    usePlayerStore.getState().playbackSessionId === seekSession;
  usePlayerStore.setState({ audioSeekInFlight: true });
  try {
    while (isCurrent()) {
      const next = usePlayerStore.getState().pendingAudioSeek;
      if (next === null) break;
      usePlayerStore.setState({ pendingAudioSeek: null });
      const actualTime = await audioService.seek(next, seekSession);
      if (!isCurrent()) break;
      if (usePlayerStore.getState().pendingAudioSeek === null)
        usePlayerStore.getState().setPlaybackTime(actualTime);
    }
    return usePlayerStore.getState().currentTime;
  } catch (error) {
    if (isCurrent()) {
      usePlayerStore.setState({
        audioRetryPosition: usePlayerStore.getState().currentTime,
        pendingAudioSeek: null,
      });
      try {
        await audioService.pause(seekSession);
      } catch (pauseError) {
        console.error('Failed to pause after seek failure', pauseError);
      }
      if (isCurrent()) await handlePlaybackFailure(error, metadata);
    }
    return usePlayerStore.getState().currentTime;
  } finally {
    if (isCurrent()) usePlayerStore.setState({ audioSeekInFlight: false, isSeeking: false });
  }
}

async function setVolume(volume: number) {
  const clamped = Math.round(Math.max(0, Math.min(100, volume)));
  usePlayerStore.getState().setVolume(clamped);
  await audioService.setVolume(clamped / 100);
}

async function playNext() {
  usePlayerStore.setState({ pendingQueuePlayback: null });
  await runPlaybackTransition(async (transitionId) => {
    const refill = queueRefillAtEnd();
    if (refill) {
      const { queueContext } = useLibraryStore.getState();
      await refill;
      if (
        !isActiveTransition(transitionId) ||
        useLibraryStore.getState().queueContext !== queueContext
      )
        return;
    }
    const { playlist, currentSongIndex } = useLibraryStore.getState();
    if (playlist.length === 0) return;

    const { repeatMode } = usePlayerStore.getState();
    const nextIdx = getManualNextIndexFn({ playlist, currentSongIndex }, repeatMode);
    if (nextIdx < 0) return;
    const song = playlist[nextIdx];
    if (song?.path) {
      await applyQueueItemPlayback(song, nextIdx, transitionId, 'next');
    }
  }, true);
}

async function playPrev(currentTime: number = 0) {
  const player = usePlayerStore.getState();
  const queue = useLibraryStore.getState();
  if (
    (player.audioLoadingCount > 0 || player.audioBuffering) &&
    getPreviousIndexFn(queue, player.repeatMode) === queue.currentSongIndex
  )
    return;
  usePlayerStore.setState({ pendingQueuePlayback: null });
  await runPlaybackTransition(async (transitionId) => {
    const { playlist, currentSongIndex } = useLibraryStore.getState();
    if (playlist.length === 0) return;

    // Check if we should just restart current song (> 3s)
    const state = usePlayerStore.getState();
    if (currentTime > 3 && !state.audioBuffering && state.audioLoadingCount === 0) {
      await seek(0); // Use the seek action to ensure UI sync
      return;
    }

    // Previous follows the visible playback order. For example, manually
    // selecting item 5 and pressing Previous plays item 4, not the item
    // that happened to be playing before item 5 was selected.
    const { repeatMode } = usePlayerStore.getState();
    const prevIdx = getPreviousIndexFn({ playlist, currentSongIndex }, repeatMode);
    if (prevIdx < 0) return;
    if (prevIdx === currentSongIndex) {
      await seek(0);
      return;
    }
    const song = playlist[prevIdx];
    if (song?.path) {
      await applyQueueItemPlayback(song, prevIdx, transitionId, 'previous');
    }
  }, true);
}

async function handlePlaybackEnded() {
  if (isPlaybackTransitionRunning()) return;
  clearFailedAudioPaths();

  await runPlaybackTransition(async (transitionId) => {
    const endedSessionId = usePlayerStore.getState().playbackSessionId;
    const isEndedSession = () =>
      isActiveTransition(transitionId) &&
      usePlayerStore.getState().playbackSessionId === endedSessionId;
    try {
      const queue = useLibraryStore.getState();
      const refill = usePlayerStore.getState().repeatMode !== 'one' && queueRefillAtEnd();
      if (refill) {
        const wasPlaying = usePlayerStore.getState().isPlaying;
        await refill;
        if (
          !isEndedSession() ||
          useLibraryStore.getState().queueContext !== queue.queueContext ||
          (wasPlaying && !usePlayerStore.getState().isPlaying)
        )
          return;
      }
      if (
        queue.queueContext?.radio &&
        !queue.queueContext.radio.disabled &&
        queue.currentSongIndex >= queue.playlist.length - 1
      ) {
        const radioId = queue.queueContext.radio.sessionId;
        const wasPlaying = usePlayerStore.getState().isPlaying;
        await waitForRadioRefill(radioId);
        if (
          !isEndedSession() ||
          useLibraryStore.getState().queueContext?.radio?.sessionId !== radioId ||
          (wasPlaying && !usePlayerStore.getState().isPlaying)
        )
          return;
      }
      const { playlist, currentSongIndex, getNextIndex } = useLibraryStore.getState();
      const { repeatMode, metadata } = usePlayerStore.getState();
      if (playlist.length === 0 || currentSongIndex < 0 || currentSongIndex >= playlist.length) {
        if (metadata?.path) {
          await applyQueueItemPlayback(metadata, currentSongIndex, transitionId, 'select', false);
        }
        return;
      }

      if (repeatMode === 'one') {
        const song = playlist[currentSongIndex];
        if (song?.path) {
          await applyQueueItemPlayback(song, currentSongIndex, transitionId, 'repeat', true, true);
        }
        return;
      }

      const nextIdx = getNextIndex(repeatMode);
      if (nextIdx === -1) {
        useLibraryStore.getState().consumeCurrentQueueItem();
        const song = useLibraryStore.getState().playlist[currentSongIndex];
        if (song?.path) {
          await applyQueueItemPlayback(song, currentSongIndex, transitionId, 'select', false);
        }
        return;
      }

      const song = playlist[nextIdx];
      if (song?.path) {
        await applyQueueItemPlayback(song, nextIdx, transitionId, 'auto', true, true);
      }
    } finally {
      // Failed loads and invalid queues must leave both the UI and SMTC stopped.
      if (isEndedSession()) {
        try {
          const snapshot = await audioService.pause(endedSessionId);
          if (isEndedSession()) {
            usePlayerStore.getState().setPlaybackSnapshot({ ...snapshot, status: 'paused' });
          }
        } catch (error) {
          console.error('Failed to stop ended playback', error);
          const state = usePlayerStore.getState();
          if (isEndedSession()) {
            state.setPlaybackSnapshot({
              session_id: endedSessionId,
              status: 'paused',
              path: state.playbackPath,
              position: state.currentTime,
              duration: state.metadata?.duration ?? null,
              volume: state.volume / 100,
            });
          }
        }
        if (isEndedSession()) {
          usePlayerStore.setState({ isAudioLoaded: false });
        }
      }
    }
  });
}

export const playbackActions = {
  restorePlayback,
  handlePlaybackFailure,
  playSong,
  playList,
  shufflePlay,
  playQueueItem,
  playNext,
  playPrev,
  handlePlaybackEnded,
  seek,
  setVolume,
  pausePlayback,
  resumePlayback,
  togglePlayback,
  toggleShuffle,
};
