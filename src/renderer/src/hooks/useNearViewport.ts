import { startTransition, useLayoutEffect, useRef, useState } from 'react';

// Within half a screen an element has to be there, as when its page comes back.
const NEAR = 0.5;
// The others are created once the page's entry animation is over.
const REST_DELAY_MS = 700;

// One per idle period, as creating all of them at once would block the page.
const waiting: (() => void)[] = [];
let idle = 0;
function createNext() {
  idle = 0;
  waiting.shift()?.();
  if (waiting.length) idle = requestIdleCallback(createNext);
}

/**
 * Whether the element should have its content: at once near its scroll viewport, elsewhere when
 * the page is idle. It then stays, as creating and removing content while scrolling drops frames.
 * A page being hidden keeps only what it needs to come back; `onLeave` runs before the rest goes.
 */
export function useNearViewport<T extends HTMLElement>(onLeave: (element: T) => void) {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  const leave = useRef<typeof onLeave>(undefined);
  useLayoutEffect(() => {
    // A page can be hidden before all of its elements have been created.
    leave.current = near ? onLeave : undefined;
  });
  useLayoutEffect(() => {
    const element = ref.current;
    const viewport = element?.closest('[data-scroll-viewport]');
    if (!element || !viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const { top, bottom } = element.getBoundingClientRect();
    const margin = bounds.height * NEAR;
    let needed = false;
    const reportNear = (isNear: boolean) => {
      needed = isNear;
      if (isNear) setNear(true);
    };
    // The observer reports a frame late, which would first paint what is on screen as empty.
    reportNear(bottom > bounds.top - margin && top < bounds.bottom + margin);
    const observer = new IntersectionObserver(
      (entries) => reportNear(entries.at(-1)!.isIntersecting),
      { root: viewport, rootMargin: `${NEAR * 100}% 0px` },
    );
    observer.observe(element);
    const create = () => startTransition(() => setNear(true));
    const timer = window.setTimeout(() => {
      waiting.push(create);
      idle ||= requestIdleCallback(createNext);
    }, REST_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      const index = waiting.indexOf(create);
      if (index >= 0) waiting.splice(index, 1);
      observer.disconnect();
      if (needed) return;
      leave.current?.(element);
      setNear(false);
    };
  }, []);
  return [ref, near] as const;
}
