import { getHistoryContext } from '@/services/localService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { getManualNextIndexFn } from '@/store/actions/queueActions';
import { audioService } from '@/services/audioService';
import type { SongMetadata } from '@/types';
import toast from 'react-hot-toast';
import { handleMissingSong } from '@/hooks/playback/handleMissingSong';
import { historyContext } from '@/utils/historyContext';
import i18n from '@/i18n/index';
import { errorMessage } from '@/utils/errorMessage';
import { preparedAudioQuality } from '@/features/online-music/preparedAudioQuality';
import { parseError } from '@shared/errors';
import type { PlaybackHistoryInfo, PlaybackTrigger } from '@shared/local-api';

let playbackTransitionRunning = false;
let playbackTransitionId = 0;
let audioLoadRequestId = 0;
const failedAudioPaths = new Set<string>();

class AudioAcquisitionError extends Error {}
class AudioLoadSupersededError extends Error {}

export async function runPlaybackTransition(
  task: (transitionId: number) => Promise<void>,
  replacePending = false,
) {
  if (
    !replacePending &&
    (playbackTransitionRunning || usePlayerStore.getState().audioLoadingCount > 0)
  )
    return;

  playbackTransitionRunning = true;
  const transitionId = ++playbackTransitionId;

  try {
    await task(transitionId);
  } finally {
    if (transitionId === playbackTransitionId) {
      playbackTransitionRunning = false;
    }
  }
}

export const isActiveTransition = (transitionId: number) => transitionId === playbackTransitionId;

export const isPlaybackTransitionRunning = () => playbackTransitionRunning;

export const currentAudioLoadRequest = () => audioLoadRequestId;

export const clearFailedAudioPaths = () => failedAudioPaths.clear();

const endReasons: Record<PlaybackTrigger, PlaybackHistoryInfo['end_reason']> = {
  next: 'skip_next',
  previous: 'skip_previous',
  reload: 'reload',
  select: 'switch',
  auto: 'switch',
  repeat: 'switch',
  restore: 'switch',
};

/** Context for a load, or a queued fallback refreshed when native playback advances. */
export function playbackHistory(
  song: SongMetadata,
  trigger: PlaybackTrigger,
): Omit<PlaybackHistoryInfo, 'expected_session'> {
  const { isShuffling, repeatMode } = usePlayerStore.getState();
  const isQueued = song.is_queue_item === true || song.is_played_queue_item === true;
  const context = isQueued ? (song.queue_context ?? null) : useLibraryStore.getState().queueContext;
  return {
    trigger,
    origin: getHistoryContext(),
    ...historyContext(context),
    user_queued: isQueued,
    shuffle: isShuffling,
    repeat_mode: repeatMode,
    end_reason: endReasons[trigger],
  };
}

function reportPlaybackFailure(error: unknown, song: SongMetadata) {
  if (error instanceof AudioLoadSupersededError) return;
  if (usePlayerStore.getState().metadata?.path !== song.path) return;
  usePlayerStore.setState({ isPlaying: false, isAudioLoaded: false, audioBuffering: false });
  if (handleMissingSong(error, song)) return;
  const { codes } = parseError(error);
  if (codes.includes('SESSION_EXPIRED')) {
    const provider = song.online?.provider;
    toast.error(errorMessage(error), {
      id: `session-expired-${provider}`,
      duration: 6000,
    });
    return;
  }
  const reason = song.online ? errorMessage(error, 'loadSong') : i18n.t('errors.loadSong');
  // Playing again right away does not help with these.
  const retryable = !['NOT_CONNECTED', 'RATE_LIMITED', 'AUDIO_RESTRICTED'].some((code) =>
    codes.includes(code),
  );
  toast.error(retryable ? i18n.t('playback.retryAfterError', { reason }) : reason, {
    id: 'audio-playback-failure',
  });
}

export async function loadAudio(
  path: string,
  song: SongMetadata,
  trigger: PlaybackTrigger,
  autoPlay = true,
  startPosition = 0,
) {
  if (trigger !== 'auto') failedAudioPaths.clear();
  const requestId = ++audioLoadRequestId;
  const previous = usePlayerStore.getState();
  usePlayerStore.setState({
    audioLoadingCount: 1,
    metadata: song,
    playbackPath: path,
    currentTime: startPosition,
    audioRetryPosition: startPosition > 0 ? startPosition : null,
    pendingAudioSeek: startPosition > 0 ? startPosition : null,
    audioSeekInFlight: false,
    isPlaying: autoPlay,
    isAudioLoaded: false,
    isSeeking: false,
    audioQuality: preparedAudioQuality.get(path) ?? null,
    surroundChannels: 0,
    virtualSurround: false,
    audioBuffering: false,
    mediaKind: 'audio',
  });
  void usePlayerStore.getState().requestLyricsForPath(path).catch(console.error);
  try {
    // While loading, isPlaying records autoplay intent and may have no native audio to pause.
    if (previous.isAudioLoaded && previous.isPlaying) await audioService.pause();
    if (requestId !== audioLoadRequestId) throw new AudioLoadSupersededError();
    let snapshot;
    try {
      snapshot = await audioService.load(path, song, playbackHistory(song, trigger));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Only confirmed source/decoder failures qualify. IPC, service, database and
      // output-device failures must not walk through the queue.
      if (
        !usePlayerStore.getState().isPlaying ||
        (!/(?:^|: )(?:AUDIO_UNAVAILABLE|DECODE): /.test(message) &&
          !message.includes('NOT_FOUND: Local audio file does not exist'))
      )
        throw error;
      throw new AudioAcquisitionError(message, { cause: error });
    }
    if (requestId !== audioLoadRequestId) return snapshot;
    const session = snapshot.session_id;
    while (requestId === audioLoadRequestId && usePlayerStore.getState().metadata?.path === path) {
      const target = usePlayerStore.getState().pendingAudioSeek;
      if (target !== null) {
        usePlayerStore.setState({ pendingAudioSeek: null });
        const position = await audioService.seek(target, session);
        snapshot = { ...snapshot, position };
        if (requestId !== audioLoadRequestId) return snapshot;
        if (usePlayerStore.getState().pendingAudioSeek === null)
          usePlayerStore.setState({ currentTime: position });
        continue;
      }
      const shouldPlay = usePlayerStore.getState().isPlaying;
      if ((snapshot.status === 'playing') === shouldPlay) break;
      snapshot = shouldPlay
        ? await audioService.resume(session)
        : await audioService.pause(session);
      const current = usePlayerStore.getState();
      if (
        requestId === audioLoadRequestId &&
        current.metadata?.path === path &&
        current.isPlaying === shouldPlay &&
        (snapshot.path !== path || (snapshot.status === 'playing') !== shouldPlay)
      ) {
        throw new Error('音频未能切换到请求的播放状态，请重试');
      }
    }
    return snapshot;
  } catch (error) {
    if (requestId !== audioLoadRequestId)
      throw new AudioLoadSupersededError(undefined, { cause: error });
    if (usePlayerStore.getState().metadata?.path === path) {
      usePlayerStore.setState({
        isPlaying: false,
        isAudioLoaded: false,
        audioBuffering: false,
        audioQuality: null,
      });
    }
    throw error;
  } finally {
    if (requestId === audioLoadRequestId)
      usePlayerStore.setState({ audioLoadingCount: 0, isSeeking: false });
  }
}

export async function handlePlaybackFailure(
  error: unknown,
  song: SongMetadata,
  acquisitionFailed = error instanceof AudioAcquisitionError,
) {
  if (error instanceof AudioLoadSupersededError) return;
  const state = usePlayerStore.getState();
  if (!song.path || state.metadata?.path !== song.path) return;
  if (!acquisitionFailed || !state.skipUnavailableAudio) {
    reportPlaybackFailure(error, song);
    return;
  }
  console.error('Audio unavailable', error);
  usePlayerStore.setState({
    isPlaying: false,
    isAudioLoaded: false,
    audioBuffering: false,
    audioRetryPosition: state.currentTime,
    pendingQueuePlayback: null,
  });
  failedAudioPaths.add(song.path);
  await runPlaybackTransition(async (transitionId) => {
    let searchIndex = useLibraryStore.getState().currentSongIndex;
    const visitedIndices = new Set([searchIndex]);
    while (isActiveTransition(transitionId) && usePlayerStore.getState().skipUnavailableAudio) {
      const queue = useLibraryStore.getState();
      const nextIndex = getManualNextIndexFn(
        { ...queue, currentSongIndex: searchIndex },
        usePlayerStore.getState().repeatMode,
      );
      const next = queue.playlist[nextIndex];
      if (!next?.path || visitedIndices.has(nextIndex)) {
        toast.error(i18n.t('player.noPlayableSongs'), { id: 'audio-playback-failure' });
        return;
      }
      visitedIndices.add(nextIndex);
      searchIndex = nextIndex;
      if (failedAudioPaths.has(next.path)) continue;
      toast.error(i18n.t('player.skipped'), { id: 'audio-playback-failure' });
      useLibraryStore.getState().setCurrentSongIndex(nextIndex);
      try {
        const snapshot = await loadAudio(next.path, next, 'auto');
        if (isActiveTransition(transitionId))
          usePlayerStore.getState().setPlaybackSnapshot(snapshot, next);
        return;
      } catch (nextError) {
        if (!isActiveTransition(transitionId)) return;
        console.error('Queue audio unavailable', nextError);
        if (!(nextError instanceof AudioAcquisitionError)) {
          reportPlaybackFailure(nextError, next);
          return;
        }
        failedAudioPaths.add(next.path);
      }
    }
  }, true);
}

export async function applyQueueItemPlayback(
  song: SongMetadata,
  index: number,
  transitionId: number,
  trigger: PlaybackTrigger,
  autoPlay = true,
  retainOnFailure = false,
) {
  if (!song.path) return;

  const previousSessionId = usePlayerStore.getState().playbackSessionId;
  useLibraryStore
    .getState()
    .setCurrentSongIndex(index, trigger === 'previous' ? 'previous' : 'forward');
  try {
    const snapshot = await loadAudio(song.path, song, trigger, autoPlay);
    if (!isActiveTransition(transitionId)) return;

    usePlayerStore.setState({ pendingQueuePlayback: null });
    usePlayerStore.getState().setPlaybackSnapshot(snapshot, song);
  } catch (error) {
    if (
      !isActiveTransition(transitionId) ||
      usePlayerStore.getState().playbackSessionId !== previousSessionId
    )
      return;
    if (retainOnFailure) {
      usePlayerStore.setState({
        pendingQueuePlayback: { song, index, sessionId: previousSessionId },
      });
    }
    console.error('Queue play failed', error);
    await handlePlaybackFailure(error, song);
  }
}
