import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { usePlayerStore } from '@/store/usePlayerStore';
import { selectPlaybackAdvancing } from '@/features/player/runtime/selectPlaybackAdvancing';
import { audioService } from '@/services/audioService';
import { useThemeStore } from '@/store/useThemeStore';
import type { LyricsFrameScheduler } from '@/features/player/lyrics/lyricsFrameScheduler';

const RENDER_TICK_MS = 75;
const CALIBRATION_INTERVAL_MS = 1500;
const SOFT_SYNC_MS = 150;
const HARD_SYNC_MS = 600;
const SOFT_NUDGE_DURATION_MS = 900;
const BACKGROUND_PAUSE_DELAY_MS = 10_000;
const REVEAL_SNAPSHOT_WAIT_MS = 350;

export function usePrecisePlaybackTime(
  currentTime: number,
  syncOnReveal: boolean,
  getRenderKey?: (currentMs: number, force?: boolean) => number | string,
  subscribeToPlayerTime = false,
  frameScheduler?: LyricsFrameScheduler,
) {
  const isPlaying = usePlayerStore(selectPlaybackAdvancing);
  const playbackRevision = usePlayerStore((state) => state.playbackRevision);
  const [renderCurrentMs, setRenderCurrentMs] = useState(currentTime * 1000);
  const [syncRevision, setSyncRevision] = useState(0);
  const [revealRevision, setRevealRevision] = useState(0);
  const [previousSyncOnReveal, setPreviousSyncOnReveal] = useState(syncOnReveal);
  const [isRevealPending, setIsRevealPending] = useState(
    () => syncOnReveal && (document.hidden || !useThemeStore.getState().backgroundPlaybackSync),
  );
  if (previousSyncOnReveal !== syncOnReveal) {
    setPreviousSyncOnReveal(syncOnReveal);
    setIsRevealPending(
      syncOnReveal && (document.hidden || !useThemeStore.getState().backgroundPlaybackSync),
    );
  }
  const [isVisibilityActive, setIsVisibilityActive] = useState(!document.hidden);
  const lastTick = useRef(0);
  const lastExternalMs = useRef(currentTime * 1000);
  const lastRenderTickRef = useRef(0);
  const lastCalibrationRef = useRef(0);
  const currentTimeRef = useRef(currentTime);
  const playbackClockStateRef = useRef({ isPlaying, playbackRevision });
  const preciseMsRef = useRef(currentTime * 1000);
  const softNudgeRemainingMsRef = useRef(0);
  const softNudgeTimeLeftMsRef = useRef(0);
  const calibrationRequestRef = useRef(false);
  const clockEpochRef = useRef(0);
  const isPlayingRef = useRef(isPlaying);
  const backgroundPauseTimerRef = useRef<number | null>(null);
  const backgroundPausedAtRef = useRef<number | null>(null);
  const externalSyncFrameRef = useRef<number | null>(null);
  const deferredExternalSyncRef = useRef(false);
  const revealPendingRef = useRef(false);
  const renderKeyRef = useRef(getRenderKey);
  const lastRenderKeyRef = useRef(getRenderKey?.(currentTime * 1000));
  const usesRenderKey = getRenderKey !== undefined;

  useLayoutEffect(() => {
    renderKeyRef.current = getRenderKey;
  }, [getRenderKey]);

  const publishRenderTime = useCallback((ms: number, force = false) => {
    if (renderKeyRef.current) {
      const renderKey = renderKeyRef.current(ms, force);
      if (!force && renderKey === lastRenderKeyRef.current) return;
      lastRenderKeyRef.current = renderKey;
    }
    setRenderCurrentMs(ms);
  }, []);

  const cancelExternalSync = useCallback(() => {
    if (externalSyncFrameRef.current === null) return;
    cancelAnimationFrame(externalSyncFrameRef.current);
    externalSyncFrameRef.current = null;
  }, []);

  const hardSync = useCallback(
    (ms: number) => {
      cancelExternalSync();
      clockEpochRef.current++;
      lastTick.current = performance.now();
      preciseMsRef.current = ms;
      softNudgeRemainingMsRef.current = 0;
      softNudgeTimeLeftMsRef.current = 0;
      publishRenderTime(ms, true);
      setSyncRevision((revision) => revision + 1);
    },
    [cancelExternalSync, publishRenderTime],
  );

  const scheduleExternalSync = useCallback(
    (ms: number) => {
      if (backgroundPausedAtRef.current !== null) {
        // The resume handler reads the latest time once, after background media controls settle.
        deferredExternalSyncRef.current = true;
        return;
      }
      cancelExternalSync();
      externalSyncFrameRef.current = requestAnimationFrame(() => {
        externalSyncFrameRef.current = null;
        if (!revealPendingRef.current) hardSync(ms);
      });
    },
    [cancelExternalSync, hardSync],
  );

  const calibrateFromAudio = useCallback(async () => {
    if (calibrationRequestRef.current) return;
    calibrationRequestRef.current = true;
    const epoch = clockEpochRef.current;
    const requestedState = usePlayerStore.getState();
    if (!selectPlaybackAdvancing(requestedState)) {
      calibrationRequestRef.current = false;
      return;
    }

    try {
      const audioMs = (await audioService.getCurrentTime()) * 1000;
      const state = usePlayerStore.getState();
      // An older IPC reply must not overwrite a seek, pause or new song.
      if (
        !selectPlaybackAdvancing(state) ||
        !Number.isFinite(audioMs) ||
        epoch !== clockEpochRef.current ||
        state.playbackSessionId !== requestedState.playbackSessionId ||
        state.playbackRevision !== requestedState.playbackRevision ||
        state.isPlaying !== requestedState.isPlaying
      )
        return;
      const driftMs = audioMs - preciseMsRef.current;
      const absDriftMs = Math.abs(driftMs);

      if (absDriftMs > HARD_SYNC_MS) {
        hardSync(audioMs);
      } else if (absDriftMs > SOFT_SYNC_MS) {
        softNudgeRemainingMsRef.current = driftMs;
        softNudgeTimeLeftMsRef.current = SOFT_NUDGE_DURATION_MS;
      } else {
        softNudgeRemainingMsRef.current = 0;
        softNudgeTimeLeftMsRef.current = 0;
      }
    } catch (error) {
      console.warn('Failed to calibrate lyric clock', error);
    } finally {
      calibrationRequestRef.current = false;
    }
  }, [hardSync]);

  useEffect(() => {
    if (document.hidden) backgroundPausedAtRef.current = performance.now();
  }, []);

  useEffect(
    () => () => {
      clockEpochRef.current++;
      cancelExternalSync();
    },
    [cancelExternalSync],
  );

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    const clearBackgroundPauseTimer = () => {
      if (backgroundPauseTimerRef.current === null) return;
      window.clearTimeout(backgroundPauseTimerRef.current);
      backgroundPauseTimerRef.current = null;
    };

    const handleVisibilityChange = () => {
      clearBackgroundPauseTimer();

      if (document.hidden) {
        cancelExternalSync();
        // 短暂最小化时维持热状态，避免频繁切回窗口造成歌词动画冷启动。
        backgroundPauseTimerRef.current = window.setTimeout(() => {
          const now = performance.now();
          if (isPlayingRef.current) {
            preciseMsRef.current +=
              Math.max(0, now - lastTick.current) * usePlayerStore.getState().playbackRate;
          }
          lastTick.current = now;
          backgroundPausedAtRef.current = now;
          if (externalSyncFrameRef.current !== null) {
            deferredExternalSyncRef.current = true;
            cancelExternalSync();
          }
          backgroundPauseTimerRef.current = null;
          setIsVisibilityActive(false);
        }, BACKGROUND_PAUSE_DELAY_MS);
        return;
      }

      const now = performance.now();
      const pausedAt = backgroundPausedAtRef.current;
      const playback = usePlayerStore.getState();
      const isAdvancing = selectPlaybackAdvancing(playback);
      const applyDeferredSync =
        pausedAt !== null && (deferredExternalSyncRef.current || !isAdvancing);
      backgroundPausedAtRef.current = null;
      deferredExternalSyncRef.current = false;
      if (isAdvancing) {
        preciseMsRef.current +=
          Math.max(0, now - (pausedAt ?? lastTick.current)) * playback.playbackRate;
      }
      lastTick.current = now;
      setIsVisibilityActive(true);
      if (!syncOnReveal) {
        if (applyDeferredSync) {
          const latestTime = subscribeToPlayerTime ? playback.currentTime : currentTimeRef.current;
          hardSync(latestTime * 1000);
        } else {
          publishRenderTime(preciseMsRef.current, true);
        }
        void calibrateFromAudio();
      }
      lastExternalMs.current = preciseMsRef.current;
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearBackgroundPauseTimer();
    };
  }, [
    calibrateFromAudio,
    cancelExternalSync,
    hardSync,
    publishRenderTime,
    subscribeToPlayerTime,
    syncOnReveal,
  ]);

  useEffect(() => {
    if (!subscribeToPlayerTime) return;

    const unsubscribe = usePlayerStore.subscribe((state, previousState) => {
      if (state.currentTime === previousState.currentTime) return;
      currentTimeRef.current = state.currentTime;
      const externalMs = state.currentTime * 1000;
      const externalStepMs = Math.abs(externalMs - lastExternalMs.current);
      const driftMs = Math.abs(externalMs - preciseMsRef.current);

      if (
        backgroundPausedAtRef.current !== null ||
        !isPlayingRef.current ||
        externalStepMs > HARD_SYNC_MS ||
        driftMs > HARD_SYNC_MS
      ) {
        scheduleExternalSync(externalMs);
      }
      lastExternalMs.current = externalMs;
    });

    return unsubscribe;
  }, [scheduleExternalSync, subscribeToPlayerTime]);

  useEffect(() => {
    if (subscribeToPlayerTime || currentTime === currentTimeRef.current) return;
    currentTimeRef.current = currentTime;
    const externalMs = currentTime * 1000;
    const externalStepMs = Math.abs(externalMs - lastExternalMs.current);
    const driftMs = Math.abs(externalMs - preciseMsRef.current);

    if (
      backgroundPausedAtRef.current !== null ||
      !isPlaying ||
      externalStepMs > HARD_SYNC_MS ||
      driftMs > HARD_SYNC_MS
    ) {
      scheduleExternalSync(externalMs);
    }
    lastExternalMs.current = externalMs;
  }, [currentTime, isPlaying, scheduleExternalSync, subscribeToPlayerTime]);

  useEffect(() => {
    const previous = playbackClockStateRef.current;
    playbackClockStateRef.current = { isPlaying, playbackRevision };
    if (previous.isPlaying !== isPlaying || previous.playbackRevision !== playbackRevision) {
      const latestTime = subscribeToPlayerTime
        ? usePlayerStore.getState().currentTime
        : currentTimeRef.current;
      scheduleExternalSync(latestTime * 1000);
    }
  }, [isPlaying, playbackRevision, scheduleExternalSync, subscribeToPlayerTime]);

  useEffect(() => {
    if (!isPlaying || !isVisibilityActive) return;
    let frame: number | null = null;
    const tick = (now: number, scheduledDeltaMs?: number) => {
      if (!selectPlaybackAdvancing(usePlayerStore.getState())) {
        lastTick.current = now;
        return;
      }
      // A reveal can reset the clock after the scheduler's last update.
      const delta = Math.min(scheduledDeltaMs ?? Infinity, Math.max(0, now - lastTick.current));
      lastTick.current = now;
      let nudgeMs = 0;
      if (softNudgeTimeLeftMsRef.current > 0) {
        const nudgeStepMs = Math.min(delta, softNudgeTimeLeftMsRef.current);
        const nudgeRatio = nudgeStepMs / softNudgeTimeLeftMsRef.current;
        nudgeMs = softNudgeRemainingMsRef.current * nudgeRatio;
        softNudgeRemainingMsRef.current -= nudgeMs;
        softNudgeTimeLeftMsRef.current -= nudgeStepMs;
        if (softNudgeTimeLeftMsRef.current <= 0) {
          softNudgeRemainingMsRef.current = 0;
        }
      }
      const advancedMs =
        preciseMsRef.current + delta * usePlayerStore.getState().playbackRate + nudgeMs;
      preciseMsRef.current = advancedMs;
      if (revealPendingRef.current) return;

      if (usesRenderKey) {
        publishRenderTime(advancedMs);
      } else if (now - lastRenderTickRef.current >= RENDER_TICK_MS) {
        lastRenderTickRef.current = now;
        publishRenderTime(advancedMs);
      }

      if (now - lastCalibrationRef.current >= CALIBRATION_INTERVAL_MS) {
        lastCalibrationRef.current = now;
        void calibrateFromAudio();
      }
    };

    lastTick.current = performance.now();
    lastRenderTickRef.current = lastTick.current;
    lastCalibrationRef.current = lastTick.current;
    const unsubscribeFrame = frameScheduler ? frameScheduler.subscribe('clock', tick) : undefined;
    const requestNextFrame = () => {
      frame = requestAnimationFrame((now) => {
        tick(now);
        requestNextFrame();
      });
    };
    if (!frameScheduler) requestNextFrame();
    return () => {
      unsubscribeFrame?.();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [
    calibrateFromAudio,
    frameScheduler,
    isPlaying,
    isVisibilityActive,
    publishRenderTime,
    usesRenderKey,
  ]);

  useLayoutEffect(() => {
    if (!syncOnReveal) return;
    let request = 0;
    let timeout: number | undefined;
    const cancelReveal = () => {
      request++;
      window.clearTimeout(timeout);
      revealPendingRef.current = false;
    };
    const finishReveal = (ms: number) => {
      cancelReveal();
      lastExternalMs.current = ms;
      hardSync(ms);
      lastCalibrationRef.current = lastTick.current;
      setRevealRevision((value) => value + 1);
      setIsRevealPending(false);
    };
    const unsubscribe = usePlayerStore.subscribe((state, previous) => {
      if (
        revealPendingRef.current &&
        ((state.isSeeking && !previous.isSeeking) ||
          state.isPlaying !== previous.isPlaying ||
          state.playbackRevision !== previous.playbackRevision ||
          state.metadata?.path !== previous.metadata?.path)
      ) {
        finishReveal(state.currentTime * 1000);
      }
    });
    const syncOnVisibility = async () => {
      if (revealPendingRef.current) return;
      const requested = usePlayerStore.getState();
      if (
        !requested.isAudioLoaded ||
        requested.isSeeking ||
        requested.audioSeekInFlight ||
        requested.audioLoadingCount > 0
      ) {
        finishReveal(requested.currentTime * 1000);
        return;
      }

      const revision = ++request;
      revealPendingRef.current = true;
      setIsRevealPending(true);
      cancelExternalSync();
      clockEpochRef.current++;
      const finishWithEstimate = () => {
        const state = usePlayerStore.getState();
        finishReveal(
          selectPlaybackAdvancing(state) ? preciseMsRef.current : state.currentTime * 1000,
        );
      };
      timeout = window.setTimeout(finishWithEstimate, REVEAL_SNAPSHOT_WAIT_MS);
      try {
        const snapshot = await audioService.getPlaybackSnapshot();
        if (revision !== request) return;
        const current = usePlayerStore.getState();
        if (
          !current.isAudioLoaded ||
          current.isSeeking ||
          current.audioSeekInFlight ||
          current.audioLoadingCount > 0 ||
          current.isPlaying !== requested.isPlaying ||
          current.playbackRevision !== requested.playbackRevision ||
          current.playbackSessionId !== requested.playbackSessionId ||
          current.metadata?.path !== requested.metadata?.path ||
          snapshot.session_id !== current.playbackSessionId ||
          snapshot.path !== current.playbackPath ||
          !Number.isFinite(snapshot.position)
        ) {
          finishWithEstimate();
          return;
        }

        finishReveal(snapshot.position * 1000);
      } catch (error) {
        if (revision !== request) return;
        console.warn('Failed to sync lyrics on reveal', error);
        finishWithEstimate();
      }
    };
    const handleVisibility = () => {
      if (document.hidden) {
        cancelReveal();
        flushSync(() => setIsRevealPending(true));
      } else {
        void syncOnVisibility();
      }
    };
    if (!document.hidden && !useThemeStore.getState().backgroundPlaybackSync)
      void syncOnVisibility();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelReveal();
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [cancelExternalSync, hardSync, syncOnReveal]);

  return {
    renderCurrentMs,
    preciseMsRef,
    syncRevision,
    revealRevision,
    isRevealPending: syncOnReveal && isRevealPending,
  };
}
