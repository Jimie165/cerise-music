import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { usePlayerStore } from '@/store/usePlayerStore';
import { selectPlaybackAdvancing } from '@/features/player/runtime/selectPlaybackAdvancing';
import { audioService } from '@/services/audioService';
import { useThemeStore } from '@/store/useThemeStore';
import type { LyricsFrameScheduler } from '@/features/player/lyrics/lyricsFrameScheduler';

const CALIBRATION_INTERVAL_MS = 1500;
const SOFT_SYNC_MS = 150;
const HARD_SYNC_MS = 600;
const SOFT_NUDGE_DURATION_MS = 900;
const BACKGROUND_PAUSE_DELAY_MS = 10_000;
const REVEAL_SNAPSHOT_WAIT_MS = 350;

type Playback = ReturnType<typeof usePlayerStore.getState>;

const canReadPosition = (state: Playback) =>
  state.isAudioLoaded &&
  !state.isSeeking &&
  !state.audioSeekInFlight &&
  state.audioLoadingCount === 0;

const playbackChanged = (state: Playback, previous: Playback) =>
  state.playbackRevision !== previous.playbackRevision ||
  state.playbackSessionId !== previous.playbackSessionId ||
  state.isPlaying !== previous.isPlaying ||
  state.metadata?.path !== previous.metadata?.path;

async function readAudioMs(requested: Playback) {
  try {
    const snapshot = await audioService.getPlaybackSnapshot();
    const current = usePlayerStore.getState();
    if (
      canReadPosition(current) &&
      !playbackChanged(current, requested) &&
      snapshot.session_id === current.playbackSessionId &&
      snapshot.path === current.playbackPath &&
      Number.isFinite(snapshot.position)
    )
      return snapshot.position * 1000;
  } catch (error) {
    console.warn('Failed to sync lyric clock', error);
  }
}

export function usePrecisePlaybackTime(
  currentTime: number,
  syncOnReveal: boolean,
  getRenderKey: (currentMs: number, force?: boolean) => number | string,
  frameScheduler?: LyricsFrameScheduler,
) {
  const isPlaying = usePlayerStore(selectPlaybackAdvancing);
  const [renderCurrentMs, setRenderCurrentMs] = useState(currentTime * 1000);
  const [syncRevision, setSyncRevision] = useState(0);
  const [revealRevision, setRevealRevision] = useState(0);
  const waitForReveal = () =>
    syncOnReveal && (document.hidden || !useThemeStore.getState().backgroundPlaybackSync);
  const [isRevealPending, setIsRevealPending] = useState(waitForReveal);
  const [previousSyncOnReveal, setPreviousSyncOnReveal] = useState(syncOnReveal);
  if (previousSyncOnReveal !== syncOnReveal) {
    setPreviousSyncOnReveal(syncOnReveal);
    setIsRevealPending(waitForReveal());
  }
  const [isVisibilityActive, setIsVisibilityActive] = useState(!document.hidden);
  const lastTick = useRef(0);
  const lastExternalMs = useRef(currentTime * 1000);
  const lastCalibrationRef = useRef(0);
  const preciseMsRef = useRef(currentTime * 1000);
  const softNudgeRemainingMsRef = useRef(0);
  const softNudgeTimeLeftMsRef = useRef(0);
  const calibrationRequestRef = useRef(false);
  const clockEpochRef = useRef(0);
  const externalSyncFrameRef = useRef<number | null>(null);
  const revealTimeout = useRef<number | undefined>(undefined);
  const renderKeyRef = useRef(getRenderKey);
  const lastRenderKeyRef = useRef(getRenderKey(currentTime * 1000));

  useLayoutEffect(() => {
    renderKeyRef.current = getRenderKey;
  }, [getRenderKey]);

  const publishRenderTime = useCallback((ms: number, force = false) => {
    const renderKey = renderKeyRef.current(ms, force);
    if (!force && renderKey === lastRenderKeyRef.current) return;
    lastRenderKeyRef.current = renderKey;
    setRenderCurrentMs(ms);
  }, []);

  const cancelExternalSync = useCallback(() => {
    if (externalSyncFrameRef.current === null) return;
    cancelAnimationFrame(externalSyncFrameRef.current);
    externalSyncFrameRef.current = null;
  }, []);

  // 面板开关只影响恢复定位，不能取消仍在等下一帧的播放进度同步。
  useLayoutEffect(() => cancelExternalSync, [cancelExternalSync]);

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

  const calibrateFromAudio = useCallback(async () => {
    const state = usePlayerStore.getState();
    if (calibrationRequestRef.current || !canReadPosition(state) || !selectPlaybackAdvancing(state))
      return;
    calibrationRequestRef.current = true;
    const epoch = clockEpochRef.current;
    const audioMs = await readAudioMs(state);
    calibrationRequestRef.current = false;
    if (
      audioMs === undefined ||
      epoch !== clockEpochRef.current ||
      !selectPlaybackAdvancing(usePlayerStore.getState())
    )
      return;

    const driftMs = audioMs - preciseMsRef.current;
    if (Math.abs(driftMs) > HARD_SYNC_MS) {
      hardSync(audioMs);
    } else {
      const adjust = Math.abs(driftMs) > SOFT_SYNC_MS;
      softNudgeRemainingMsRef.current = adjust ? driftMs : 0;
      softNudgeTimeLeftMsRef.current = adjust ? SOFT_NUDGE_DURATION_MS : 0;
    }
  }, [hardSync]);

  useLayoutEffect(() => {
    let pauseTimer: number | undefined;
    let paused = document.hidden;
    let deferredSync = false;
    if (paused) lastTick.current = performance.now();

    const clearRevealTimeout = () => {
      window.clearTimeout(revealTimeout.current);
      revealTimeout.current = undefined;
    };
    const cancelReveal = () => {
      clockEpochRef.current++;
      clearRevealTimeout();
    };
    // 定位、超时和播放状态变化都通过 hardSync 使旧快照失效。
    const finishReveal = (ms: number) => {
      clearRevealTimeout();
      deferredSync = false;
      lastExternalMs.current = ms;
      hardSync(ms);
      lastCalibrationRef.current = lastTick.current;
      setRevealRevision((value) => value + 1);
      setIsRevealPending(false);
    };
    const reveal = async () => {
      cancelExternalSync();
      const state = usePlayerStore.getState();
      if (!canReadPosition(state)) {
        finishReveal(state.currentTime * 1000);
        return;
      }
      const epoch = ++clockEpochRef.current;
      setIsRevealPending(true);
      const finishWithEstimate = () => {
        const current = usePlayerStore.getState();
        finishReveal(
          !deferredSync && selectPlaybackAdvancing(current)
            ? preciseMsRef.current
            : current.currentTime * 1000,
        );
      };
      revealTimeout.current = window.setTimeout(finishWithEstimate, REVEAL_SNAPSHOT_WAIT_MS);
      const ms = await readAudioMs(state);
      if (epoch !== clockEpochRef.current) return;
      if (ms === undefined) finishWithEstimate();
      else finishReveal(ms);
    };

    const unsubscribe = usePlayerStore.subscribe((state, previous) => {
      if (revealTimeout.current !== undefined) {
        if (playbackChanged(state, previous) || (state.isSeeking && !previous.isSeeking))
          finishReveal(state.currentTime * 1000);
        return;
      }
      const advancing = selectPlaybackAdvancing(state);
      const changed =
        advancing !== selectPlaybackAdvancing(previous) ||
        state.playbackRevision !== previous.playbackRevision;
      if (!changed && state.currentTime === previous.currentTime) return;
      const ms = state.currentTime * 1000;
      const needsSync =
        changed ||
        !advancing ||
        Math.abs(ms - lastExternalMs.current) > HARD_SYNC_MS ||
        Math.abs(ms - preciseMsRef.current) > HARD_SYNC_MS;
      lastExternalMs.current = ms;
      if (paused) {
        deferredSync = true;
      } else if (needsSync) {
        cancelExternalSync();
        externalSyncFrameRef.current = requestAnimationFrame(() => {
          externalSyncFrameRef.current = null;
          hardSync(ms);
        });
      }
    });

    const pause = () => {
      paused = true;
      deferredSync ||= externalSyncFrameRef.current !== null;
      cancelExternalSync();
      setIsVisibilityActive(false);
    };
    const handleVisibility = () => {
      window.clearTimeout(pauseTimer);
      if (document.hidden) {
        cancelReveal();
        deferredSync ||= externalSyncFrameRef.current !== null;
        cancelExternalSync();
        if (syncOnReveal) flushSync(() => setIsRevealPending(true));
        // 短暂最小化时保留动画时钟，长时间隐藏后再停帧。
        pauseTimer = window.setTimeout(pause, BACKGROUND_PAUSE_DELAY_MS);
        return;
      }

      const now = performance.now();
      const state = usePlayerStore.getState();
      if (selectPlaybackAdvancing(state)) {
        preciseMsRef.current += Math.max(0, now - lastTick.current) * state.playbackRate;
      }
      lastTick.current = now;
      paused = false;
      setIsVisibilityActive(true);
      if (syncOnReveal) {
        void reveal();
      } else {
        if (deferredSync || !selectPlaybackAdvancing(state)) hardSync(state.currentTime * 1000);
        else publishRenderTime(preciseMsRef.current, true);
        deferredSync = false;
        lastExternalMs.current = preciseMsRef.current;
        void calibrateFromAudio();
      }
    };

    if (paused) pauseTimer = window.setTimeout(pause, BACKGROUND_PAUSE_DELAY_MS);
    else if (syncOnReveal && !useThemeStore.getState().backgroundPlaybackSync) void reveal();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      unsubscribe();
      window.clearTimeout(pauseTimer);
      cancelReveal();
    };
  }, [calibrateFromAudio, cancelExternalSync, hardSync, publishRenderTime, syncOnReveal]);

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
      if (revealTimeout.current !== undefined) return;

      publishRenderTime(advancedMs);

      if (now - lastCalibrationRef.current >= CALIBRATION_INTERVAL_MS) {
        lastCalibrationRef.current = now;
        void calibrateFromAudio();
      }
    };

    lastTick.current = performance.now();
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
  }, [calibrateFromAudio, frameScheduler, isPlaying, isVisibilityActive, publishRenderTime]);

  return {
    renderCurrentMs,
    preciseMsRef,
    syncRevision,
    revealRevision,
    isRevealPending: syncOnReveal && isRevealPending,
  };
}
