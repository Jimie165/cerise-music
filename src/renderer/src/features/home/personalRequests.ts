import type { MusicProvider } from '@shared/music-catalog';

// One serial queue per service, shared by recommendation reads and genre sync.
function lane() {
  return { tail: Promise.resolve(), nextStart: 0, pausedUntil: 0, penalty: 0, genreInterval: 1000 };
}
const lanes = { netease: lane(), qq: lane(), kugou: lane() };
export const paused = new Error('个性化请求已暂停');
export const resumeTime = (provider: MusicProvider) => lanes[provider].pausedUntil;
export const genreInterval = (provider: MusicProvider) => lanes[provider].genreInterval;

export function personalRequest<T>(
  provider: MusicProvider,
  active: () => boolean,
  fetch: () => Promise<T>,
) {
  const state = lanes[provider];
  const request = state.tail.then(async () => {
    if (Date.now() < state.pausedUntil || !active()) throw paused;
    const delay = state.nextStart - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    if (!active()) throw paused;
    state.nextStart = Date.now() + (provider === 'netease' ? 500 : 250);
    try {
      const result = await fetch();
      if (Date.now() > state.pausedUntil + 600000) state.penalty = 0;
      return result;
    } catch (error) {
      if (/网易云请求失败（405）|HTTP 429|请求失败（429）|操作频繁/.test(String(error))) {
        state.penalty = Math.min(1800000, state.penalty ? state.penalty * 2 : 300000);
        state.pausedUntil = Date.now() + state.penalty;
        state.genreInterval = Math.min(8000, state.genreInterval * 2);
      }
      throw error;
    }
  });
  state.tail = request.then(
    () => undefined,
    () => undefined,
  );
  return request;
}
