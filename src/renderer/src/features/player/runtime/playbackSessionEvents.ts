import { usePlayerStore } from '@/store/usePlayerStore';

/** Hold terminal events until their native session has been adopted by the renderer. */
export function createPlaybackSessionEvents() {
  let disposed = false;
  const pending: { session: number; run: () => void }[] = [];
  const flush = () => {
    if (disposed) return;
    const state = usePlayerStore.getState();
    if (state.audioLoadingCount > 0) return;
    const ready = pending.splice(0);
    for (const event of ready) {
      const current = usePlayerStore.getState();
      if (event.session < current.playbackSessionId) continue;
      if (event.session === current.playbackSessionId && current.audioLoadingCount === 0)
        event.run();
      else pending.push(event);
    }
  };
  const unsubscribe = usePlayerStore.subscribe((state, previous) => {
    if (state.playbackSessionId === 0 && previous.playbackSessionId !== 0) pending.length = 0;
    if (
      state.playbackSessionId !== previous.playbackSessionId ||
      state.audioLoadingCount !== previous.audioLoadingCount
    )
      queueMicrotask(flush);
  });
  return {
    dispatch(session: number, run: () => void) {
      if (disposed) return;
      const state = usePlayerStore.getState();
      if (session < state.playbackSessionId) return;
      if (session === state.playbackSessionId && state.audioLoadingCount === 0) run();
      else pending.push({ session, run });
    },
    dispose() {
      disposed = true;
      pending.length = 0;
      unsubscribe();
    },
  };
}
