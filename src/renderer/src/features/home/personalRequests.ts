import type { MusicProvider } from '@shared/music-catalog';
import { parseError } from '@shared/errors';

export type RequestPriority = 'foreground' | 'background';

interface QueuedTask {
  active: () => boolean;
  run: () => Promise<void>;
  reject: (reason: unknown) => void;
}

// Per-service paced concurrency queue with foreground/background priority:
// foreground home refreshes always jump ahead of background genre sync, and requests are
// paced by start interval rather than serially blocking on full network RTT.
function lane(minInterval: number, maxConcurrent: number) {
  return {
    minInterval,
    maxConcurrent,
    inFlight: 0,
    started: 0,
    limited: 0,
    nextStart: 0,
    pausedUntil: 0,
    penalty: 0,
    genreInterval: 1000,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    high: [] as QueuedTask[],
    low: [] as QueuedTask[],
  };
}

const lanes = {
  netease: lane(900, 2),
  qq: lane(200, 3),
  kugou: lane(250, 3),
};
export const paused = new Error('个性化请求已暂停');
export const resumeTime = (provider: MusicProvider) => lanes[provider].pausedUntil;
export const genreInterval = (provider: MusicProvider) => lanes[provider].genreInterval;

function rejectQueued(state: ReturnType<typeof lane>) {
  if (state.timer !== undefined) {
    clearTimeout(state.timer);
    state.timer = undefined;
  }
  while (state.high.length) state.high.shift()!.reject(paused);
  while (state.low.length) state.low.shift()!.reject(paused);
}

function pump(provider: MusicProvider) {
  const state = lanes[provider];
  if (Date.now() < state.pausedUntil) {
    rejectQueued(state);
    return;
  }
  while (state.inFlight < state.maxConcurrent) {
    const queue = state.high.length ? state.high : state.low;
    if (!queue.length) return;
    const now = Date.now();
    const wait = state.nextStart - now;
    if (wait > 0) {
      if (state.timer === undefined) {
        state.timer = setTimeout(() => {
          state.timer = undefined;
          pump(provider);
        }, wait);
      }
      return;
    }
    const task = queue.shift()!;
    if (!task.active()) {
      task.reject(paused);
      continue;
    }
    state.inFlight++;
    state.nextStart = now + state.minInterval;
    void task.run().finally(() => {
      state.inFlight--;
      pump(provider);
    });
  }
}

// A playback request can join a queued background lookup before it starts.
export function promotePersonalRequest(provider: MusicProvider, active: () => boolean) {
  const { low, high } = lanes[provider];
  const index = low.findIndex((task) => task.active === active);
  if (index >= 0) high.push(...low.splice(index, 1));
}

export function personalRequest<T>(
  provider: MusicProvider,
  active: () => boolean,
  fetch: () => Promise<T>,
  priority: RequestPriority = 'foreground',
): Promise<T> {
  const queued = Date.now();
  const state = lanes[provider];
  if (Date.now() < state.pausedUntil || !active()) return Promise.reject(paused);
  return new Promise<T>((resolve, reject) => {
    const task: QueuedTask = {
      active,
      reject,
      run: async () => {
        if (Date.now() < state.pausedUntil || !active()) {
          reject(paused);
          return;
        }
        const start = Date.now();
        state.started++;
        try {
          const result = await fetch();
          if (Date.now() > state.pausedUntil + 600000) state.penalty = 0;
          resolve(result);
        } catch (error) {
          if (parseError(error).codes.includes('RATE_LIMITED')) {
            state.limited++;
            // Requests started before this pause belong to the same rate-limit event.
            if (start >= state.pausedUntil) {
              state.penalty = Math.min(1800000, state.penalty ? state.penalty * 2 : 300000);
              state.pausedUntil = Date.now() + state.penalty;
              state.genreInterval = Math.min(8000, state.genreInterval * 2);
              rejectQueued(state);
            }
          }
          reject(error instanceof Error ? error : new Error(String(error)));
        } finally {
          if (import.meta.env?.DEV)
            console.debug('[推荐请求]', provider, {
              priority,
              requests: state.started,
              limited: state.limited,
              queueMs: start - queued,
              requestMs: Date.now() - start,
              backoffMs: Math.max(0, state.pausedUntil - Date.now()),
            });
        }
      },
    };
    (priority === 'foreground' ? state.high : state.low).push(task);
    pump(provider);
  });
}
