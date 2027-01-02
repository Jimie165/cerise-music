import { startTransition, useLayoutEffect, useRef, useState } from 'react';

// Keep a screen ahead in either direction, including on return.
const NEAR = 1;
const REST_DELAY_MS = 400;
// Chromium can hold an idle callback on a still page until something asks for a frame.
const IDLE_OPTIONS = { timeout: 1000 };

type Job = () => void;
const queues = new WeakMap<Element, ReturnType<typeof createQueue>>();

// Chromium can report idle time between scroll frames. Save that time for approaching shelves.
function createQueue(viewport: Element) {
  const jobs = new Set<Job>();
  let timer = 0;
  let idle = 0;
  const cancel = () => {
    clearTimeout(timer);
    cancelIdleCallback(idle);
  };
  const remove = (job: Job) => {
    if (!jobs.delete(job)) return false;
    if (!jobs.size) {
      cancel();
      viewport.removeEventListener('scroll', postpone);
      queues.delete(viewport);
    }
    return true;
  };
  const createNext = () => {
    const next = jobs.values().next().value!;
    remove(next);
    startTransition(next);
    if (jobs.size) idle = requestIdleCallback(createNext, IDLE_OPTIONS);
  };
  const postpone = () => {
    cancel();
    timer = window.setTimeout(() => {
      idle = requestIdleCallback(createNext, IDLE_OPTIONS);
    }, REST_DELAY_MS);
  };
  viewport.addEventListener('scroll', postpone, { passive: true });
  postpone();
  const queue = { jobs, remove };
  queues.set(viewport, queue);
  return queue;
}

// Activity keeps mounted shelves across visits. Only unfinished work needs to resume.
export function useNearViewport<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    if (ready) return;
    const element = ref.current;
    const viewport = element?.closest('[data-scroll-viewport]');
    if (!element || !viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const { top, bottom } = element.getBoundingClientRect();
    const margin = bounds.height * NEAR;
    const create = () => setReady(true);
    // The observer reports a frame late, which would first paint what is on screen as empty.
    if (bottom > bounds.top - margin && top < bounds.bottom + margin) {
      create();
      return;
    }
    const queue = queues.get(viewport) ?? createQueue(viewport);
    queue.jobs.add(create);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)!.isIntersecting && queue.remove(create)) startTransition(create);
      },
      { root: viewport, rootMargin: `${NEAR * 100}% 0px` },
    );
    observer.observe(element);
    return () => {
      queue.remove(create);
      observer.disconnect();
    };
  }, [ready]);
  return [ref, ready] as const;
}
