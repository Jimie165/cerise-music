import { useEffect } from 'react';
import { activityRecorder, searchOrigin } from '@/services/activityService';
import { setHistoryContext } from '@/services/localService';
import { getCurrentPlaylistDetail, useNavigationStore } from '@/store/useNavigationStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';

function context() {
  const navigation = useNavigationStore.getState();
  const player = usePlayerStore.getState();
  const overlay = navigation.activeOverlay;
  const target = overlay?.data as
    | { id?: number | string; name?: string; provider?: string }
    | undefined;
  return {
    page: navigation.currentPage,
    page_instance: navigation.scrollKey,
    overlay: overlay?.type ?? null,
    target: target ? { id: target.id, name: target.name, provider: target.provider } : null,
    playlist: getCurrentPlaylistDetail(navigation)?.id ?? null,
    search_query: navigation.searchQuery,
    search_origin: searchOrigin(navigation.searchQuery),
    playback_session: player.playbackSessionId,
    media_path: player.metadata?.path ?? null,
    queue_context: useLibraryStore.getState().queueContext,
  };
}
export function useHistoryCollection(): void {
  useEffect(() => {
    let selectedExposure: string | null = null;
    let refreshExposures = () => {};
    setHistoryContext(() => ({ ...context(), exposure_id: selectedExposure }));
    const send = (
      type: Parameters<Awaited<ReturnType<typeof activityRecorder>>>[0],
      data: Record<string, unknown>,
    ) => {
      const captured = { ...context(), occurred_at: Date.now(), ...data };
      void activityRecorder()
        .then((record) => record(type, captured))
        .catch((error) => console.error('History collection failed', error));
    };
    const viewKey = () => {
      const {
        playback_session: _session,
        media_path: _path,
        queue_context: _queue,
        search_query: _query,
        search_origin: _search,
        ...view
      } = context();
      return JSON.stringify(view);
    };
    let view = viewKey();
    let entered = document.visibilityState === 'visible' ? performance.now() : null;
    let elapsed = 0;
    const navigation = useNavigationStore.subscribe(() => {
      const next = viewKey();
      if (next === view) return;
      send('navigation', {
        previous: JSON.parse(view),
        visible_ms: elapsed + (entered === null ? 0 : performance.now() - entered),
      });
      elapsed = 0;
      entered = document.visibilityState === 'visible' ? performance.now() : null;
      view = next;
      refreshExposures();
    });
    const recordQueue = (items: ReturnType<typeof useLibraryStore.getState>['playlist']) => {
      const batch = crypto.randomUUID();
      const count = Math.max(1, Math.ceil(items.length / 100));
      for (let part = 0; part < count; part++)
        send('queue', {
          batch,
          part,
          parts: count,
          size: items.length,
          items: items.slice(part * 100, (part + 1) * 100).map((song, index) => ({
            position: part * 100 + index,
            path: song.path,
            occurrence: song.unique_id,
            user_queued: song.is_queue_item,
            origin: song.queue_context,
          })),
        });
    };
    const queue = useLibraryStore.subscribe((state, previous) => {
      if (
        state.playlist !== previous.playlist &&
        state.queueConsumptionRevision === previous.queueConsumptionRevision
      )
        recordQueue(state.playlist);
    });
    recordQueue(useLibraryStore.getState().playlist);
    const player = usePlayerStore.subscribe((state, previous) => {
      if (state.isShuffling !== previous.isShuffling || state.repeatMode !== previous.repeatMode)
        send('operation', {
          method: 'playback.mode',
          shuffle: state.isShuffling,
          repeat_mode: state.repeatMode,
        });
    });
    const seen = new WeakMap<Element, string>();
    const visible = new Map<
      Element,
      {
        id: string;
        position: string | null;
        start: number;
        target: string;
        context: Record<string, unknown>;
        record: ReturnType<typeof activityRecorder>;
      }
    >();
    const finish = (element: Element) => {
      const entry = visible.get(element);
      if (!entry) return;
      visible.delete(element);
      const visibleMs = performance.now() - entry.start;
      void entry.record
        .then((record) =>
          record(
            'exposure',
            {
              ...entry.context,
              phase: 'end',
              exposure_id: entry.id,
              target: entry.target,
              position: entry.position,
              visible_ms: visibleMs,
              rule: 'intersection-half-v1',
            },
            `${entry.id}:end`,
          ),
        )
        .catch(console.error);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (
            entry.isIntersecting &&
            entry.intersectionRatio >= 0.5 &&
            document.visibilityState === 'visible'
          ) {
            const target = entry.target.getAttribute('data-history-target');
            if (target && !visible.has(entry.target)) {
              const id = crypto.randomUUID();
              const record = activityRecorder();
              const captured = context();
              void record
                .then((write) =>
                  write(
                    'exposure',
                    {
                      ...captured,
                      target,
                      exposure_id: id,
                      phase: 'start',
                      position: entry.target.getAttribute('data-history-position'),
                      rule: 'intersection-half-v1',
                    },
                    id,
                  ),
                )
                .catch(console.error);
              visible.set(entry.target, {
                id,
                position: entry.target.getAttribute('data-history-position'),
                start: performance.now(),
                target,
                context: captured,
                record,
              });
            }
          } else finish(entry.target);
        }
      },
      { threshold: [0, 0.5] },
    );
    refreshExposures = () => {
      for (const element of visible.keys()) finish(element);
      observer.disconnect();
      for (const element of document.querySelectorAll('[data-history-target]'))
        observer.observe(element);
    };
    const click = (event: MouseEvent) => {
      const element =
        event.target instanceof Element ? event.target.closest('[data-history-target]') : null;
      selectedExposure = element ? (visible.get(element)?.id ?? null) : null;
      if (element)
        send('operation', {
          method: 'content.click',
          target: element.getAttribute('data-history-target'),
          exposure_id: selectedExposure,
        });
    };
    document.addEventListener('click', click, true);
    const observe = (element: Element) => {
      const target = element.getAttribute('data-history-target');
      if (target && seen.get(element) !== target) {
        finish(element);
        seen.set(element, target);
        observer.unobserve(element);
        observer.observe(element);
      }
    };
    const mutations = new MutationObserver((records) => {
      for (const mutation of records) {
        if (mutation.target instanceof Element && mutation.target.closest('[data-lyrics-panel]'))
          continue;
        if (mutation.type === 'attributes') observe(mutation.target as Element);
        for (const node of mutation.addedNodes)
          if (node instanceof Element) {
            observe(node);
            for (const child of node.querySelectorAll('[data-history-target]')) observe(child);
          }
      }
      for (const element of visible.keys())
        if (!element.isConnected) {
          finish(element);
          observer.unobserve(element);
        }
    });
    const refreshRoots = () => {
      mutations.disconnect();
      for (const root of document.querySelectorAll('[data-history-root]')) {
        mutations.observe(root, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-history-target'],
        });
        for (const element of root.querySelectorAll('[data-history-target]')) observe(element);
      }
      for (const element of visible.keys())
        if (!element.isConnected) {
          finish(element);
          observer.unobserve(element);
        }
    };
    window.addEventListener('cerise:history-roots', refreshRoots);
    refreshRoots();
    const visibility = () => {
      if (entered !== null) elapsed += performance.now() - entered;
      entered = document.visibilityState === 'visible' ? performance.now() : null;
      for (const element of visible.keys()) finish(element);
      send('visibility', { state: document.visibilityState });
      observer.disconnect();
      for (const element of document.querySelectorAll('[data-history-target]'))
        observer.observe(element);
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('cerise:history-changed', visibility);
    send('navigation', { action: 'mount' });
    return () => {
      document.removeEventListener('click', click, true);
      navigation();
      queue();
      player();
      mutations.disconnect();
      window.removeEventListener('cerise:history-roots', refreshRoots);
      observer.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('cerise:history-changed', visibility);
      for (const element of visible.keys()) finish(element);
      setHistoryContext(() => ({}));
    };
  }, []);
}
