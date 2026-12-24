import { createPlaybackSessionEvents } from '@/features/player/runtime/playbackSessionEvents';
import i18n from '@/i18n/index';
import { errorMessage } from '@/utils/errorMessage';
import { useEffect, useRef } from 'react';
import { listenDesktopEvent } from '@/services/eventService';
import { audioService } from '@/services/audioService';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { PlaybackSnapshot } from '@/types';
import { useAutoOnlineLyrics } from '@/features/player/runtime/useAutoOnlineLyrics';
import { toast } from 'react-hot-toast';
import { handleAudioOutputError } from '@/features/player/runtime/handleAudioOutputError';
import type { AudioOutputError } from '@/features/player/runtime/handleAudioOutputError';
import { startOnlineAudioPrefetch } from '@/features/online-music/startOnlineAudioPrefetch';
import { startRadioRuntime } from '@/features/online-music/radioPlaybackRuntime';

function usePlaybackRuntime() {
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const mediaKind = usePlayerStore((state) => state.mediaKind);
  const isSeeking = usePlayerStore((state) => state.isSeeking);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const metadata = usePlayerStore((state) => state.metadata);
  const restartTrigger = usePlayerStore((state) => state.restartTrigger);
  const playbackPath = usePlayerStore((state) => state.playbackPath);
  const playbackSessionId = usePlayerStore((state) => state.playbackSessionId);
  const setPlaybackSnapshot = usePlayerStore((state) => state.setPlaybackSnapshot);
  const setPlaybackTime = usePlayerStore((state) => state.setPlaybackTime);
  const resetPlaybackClock = usePlayerStore((state) => state.resetPlaybackClock);
  const {
    handlePlaybackEnded,
    handlePlaybackFailure,
    pausePlayback,
    playNext,
    playPrev,
    resumePlayback,
    seek,
  } = usePlaybackActions();

  const currentTimeRef = useRef(currentTime);
  const isSeekingRef = useRef(isSeeking);
  const callbacksRef = useRef({
    handlePlaybackEnded,
    handlePlaybackFailure,
    pausePlayback,
    playNext,
    playPrev,
    resumePlayback,
    seek,
  });
  const positionAnchorRef = useRef({
    position: currentTime,
    updatedAt: 0,
  });

  useEffect(() => {
    currentTimeRef.current = currentTime;
    isSeekingRef.current = isSeeking;
  }, [currentTime, isSeeking]);

  useEffect(() => {
    callbacksRef.current = {
      handlePlaybackEnded,
      handlePlaybackFailure,
      pausePlayback,
      playNext,
      playPrev,
      resumePlayback,
      seek,
    };
  }, [
    handlePlaybackEnded,
    handlePlaybackFailure,
    pausePlayback,
    playNext,
    playPrev,
    resumePlayback,
    seek,
  ]);

  useEffect(() => {
    let disposed = false;
    const unlisten: Array<() => void> = [];
    const sessionEvents = createPlaybackSessionEvents();

    const register = async <T>(event: string, handler: (payload: T) => void | Promise<void>) => {
      const cleanup = await listenDesktopEvent<T>(event, (eventData) => {
        if (!disposed) {
          void handler(eventData.payload);
        }
      });
      if (disposed) {
        cleanup();
      } else {
        unlisten.push(cleanup);
      }
    };

    void register('smtc:next', () => callbacksRef.current.playNext());
    void register('smtc:previous', () => callbacksRef.current.playPrev(currentTimeRef.current));
    void register('smtc:play', () => callbacksRef.current.resumePlayback());
    void register('smtc:pause', () => callbacksRef.current.pausePlayback());
    void register<number>('smtc:seek', (requestedTime) => {
      const time = Number(requestedTime);
      if (Number.isFinite(time)) void callbacksRef.current.seek(time);
    });
    void register<number>('audio:ended', (endedSessionId) =>
      sessionEvents.dispatch(endedSessionId, () => {
        const state = usePlayerStore.getState();
        if (state.audioRetryPosition !== null) return;
        void callbacksRef.current.handlePlaybackEnded();
      }),
    );
    void register<{ session_id: number; buffering: boolean }>('audio:buffering', (event) => {
      const state = usePlayerStore.getState();
      if (
        state.mediaKind !== 'audio' ||
        state.audioLoadingCount > 0 ||
        !state.isAudioLoaded ||
        state.playbackSessionId !== event.session_id
      ) {
        return;
      }
      if (event.buffering) {
        usePlayerStore.setState({ audioBuffering: true });
      } else {
        void audioService
          .getPlaybackSnapshot()
          .then((snapshot) => {
            const current = usePlayerStore.getState();
            if (
              disposed ||
              !current.isAudioLoaded ||
              current.audioLoadingCount > 0 ||
              current.playbackSessionId !== event.session_id ||
              snapshot.session_id !== event.session_id ||
              snapshot.path !== current.playbackPath
            ) {
              return;
            }
            current.setPlaybackSnapshot(snapshot);
            positionAnchorRef.current = {
              position: snapshot.position,
              updatedAt: performance.now(),
            };
          })
          .catch(console.error);
      }
    });
    void register<{ session_id: number; message: string }>('audio:playback-error', (error) =>
      sessionEvents.dispatch(error.session_id, () => {
        const state = usePlayerStore.getState();
        if (!state.isAudioLoaded) return;
        usePlayerStore.setState({
          isPlaying: false,
          isAudioLoaded: false,
          audioBuffering: false,
          audioRetryPosition: state.currentTime,
        });
        if (state.metadata) {
          void callbacksRef.current.handlePlaybackFailure(
            new Error(error.message),
            state.metadata,
            state.isPlaying,
          );
        }
      }),
    );
    void register<AudioOutputError>('audio:output-error', (error) =>
      sessionEvents.dispatch(error.session_id, () => handleAudioOutputError(error)),
    );
    void register<{ message: string; restarting: boolean }>('local:unavailable', (error) => {
      const state = usePlayerStore.getState();
      usePlayerStore.setState({
        isPlaying: false,
        isAudioLoaded: false,
        audioBuffering: false,
        audioRetryPosition: state.currentTime,
        // A restarted core numbers its sessions afresh; drop the old one so its events apply.
        playbackSessionId: 0,
      });
      if (error.restarting) toast.error(i18n.t('player.interrupted'));
      else
        toast.error(
          i18n.t('player.serviceUnavailable', {
            reason: errorMessage(error.message, 'restartApp'),
          }),
        );
    });
    // Recording failures never interrupt playback; they are surfaced for diagnosis only.
    void register<{ method: string; message: string }>('history:error', (error) =>
      console.error(`Listening history failed (${error.method}): ${error.message}`),
    );
    void register<PlaybackSnapshot>('audio:state-changed', (snapshot) => {
      const state = usePlayerStore.getState();
      if (
        snapshot.status === 'ended' ||
        (snapshot.session_id !== 0 &&
          state.playbackSessionId !== 0 &&
          snapshot.session_id < state.playbackSessionId)
      ) {
        return;
      }
      state.setPlaybackSnapshot(snapshot);
      const current = usePlayerStore.getState();
      if (
        current.playbackSessionId !== snapshot.session_id ||
        current.playbackPath !== snapshot.path
      )
        return;
      positionAnchorRef.current = {
        position: snapshot.position,
        updatedAt: performance.now(),
      };
    });

    return () => {
      disposed = true;
      sessionEvents.dispose();
      for (const cleanup of unlisten) cleanup();
    };
  }, []);

  useEffect(() => {
    const trackKey = metadata?.path ?? '';
    if (!trackKey || trackKey === playbackPath) return;
    resetPlaybackClock(trackKey);
  }, [metadata?.path, playbackPath, resetPlaybackClock]);

  useEffect(() => {
    if (!isPlaying || mediaKind !== 'audio' || isSeeking) {
      positionAnchorRef.current = {
        position: currentTime,
        updatedAt: performance.now(),
      };
    }
  }, [currentTime, isPlaying, isSeeking, mediaKind]);

  const previousSessionId = useRef(playbackSessionId);
  useEffect(() => {
    if (previousSessionId.current === playbackSessionId) return;
    previousSessionId.current = playbackSessionId;
    positionAnchorRef.current = {
      position: currentTime,
      updatedAt: performance.now(),
    };
  }, [currentTime, playbackSessionId]);

  const previousRestartTrigger = useRef(restartTrigger);
  useEffect(() => {
    if (previousRestartTrigger.current !== restartTrigger) {
      resetPlaybackClock(metadata?.path ?? null);
      previousRestartTrigger.current = restartTrigger;
    }
  }, [metadata?.path, resetPlaybackClock, restartTrigger]);

  useEffect(() => {
    if (!isPlaying || mediaKind !== 'audio') return;

    let disposed = false;
    const poll = async () => {
      if (disposed || isSeekingRef.current || usePlayerStore.getState().audioLoadingCount > 0)
        return;
      try {
        const snapshot = await audioService.getPlaybackSnapshot();
        if (!disposed && !isSeekingRef.current && snapshot.status !== 'ended') {
          setPlaybackSnapshot(snapshot);
          const current = usePlayerStore.getState();
          if (
            current.playbackSessionId !== snapshot.session_id ||
            current.playbackPath !== snapshot.path
          ) {
            return;
          }
          positionAnchorRef.current = {
            position: snapshot.position,
            updatedAt: performance.now(),
          };
        }
      } catch (error) {
        if (!disposed) console.warn('Failed to sync playback snapshot', error);
      }
    };

    void poll();
    const interval = window.setInterval(() => void poll(), 1000);
    const clock = window.setInterval(() => {
      const state = usePlayerStore.getState();
      if (
        disposed ||
        state.mediaKind !== 'audio' ||
        !state.isPlaying ||
        state.audioBuffering ||
        state.isSeeking ||
        state.audioLoadingCount > 0
      ) {
        return;
      }

      const elapsed = (performance.now() - positionAnchorRef.current.updatedAt) / 1000;
      const duration = state.metadata?.duration;
      const nextPosition =
        duration && duration > 0
          ? Math.min(positionAnchorRef.current.position + elapsed, duration)
          : positionAnchorRef.current.position + elapsed;
      setPlaybackTime(nextPosition);
    }, 100);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.clearInterval(clock);
    };
  }, [isPlaying, mediaKind, setPlaybackSnapshot, setPlaybackTime]);
}

export function PlaybackRuntime() {
  usePlaybackRuntime();
  useAutoOnlineLyrics();
  useEffect(startOnlineAudioPrefetch, []);
  useEffect(startRadioRuntime, []);
  return null;
}
