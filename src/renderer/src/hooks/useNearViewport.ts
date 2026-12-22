import { startTransition, useLayoutEffect, useRef, useState } from 'react';

// Within half a screen an element has to be there, as when its page comes back.
const NEAR = 0.5;
// Once the page's entry animation is over, elements further ahead are created bit by bit, so
// that scrolling towards them neither drops frames nor shows them empty.
const AHEAD = 1.5;
const AHEAD_DELAY_MS = 700;

/**
 * Whether the element is close enough to its scroll viewport to have its content. `onLeave` runs
 * while that is still there. Content holding the focus stays until the focus moves on. A page
 * being hidden keeps only what it needs to come back.
 */
export function useNearViewport<T extends HTMLElement>(onLeave: (element: T) => void) {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  const leave = useRef<typeof onLeave>(undefined);
  useLayoutEffect(() => {
    // Observing an element reports it even if it has long been far.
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
    // The observers report a frame late, which would first paint what is on screen as empty.
    reportNear(bottom > bounds.top - margin && top < bounds.bottom + margin);
    const observe = (screens: number, report: (isNear: boolean) => void) => {
      const observer = new IntersectionObserver(
        (entries) => report(entries.at(-1)!.isIntersecting),
        { root: viewport, rootMargin: `${screens * 100}% 0px` },
      );
      observer.observe(element);
      return observer;
    };
    const nearby = observe(NEAR, reportNear);
    let ahead: IntersectionObserver | undefined;
    let isAhead = true;
    const applyAhead = () => {
      // Removing the focused element would send the keyboard back to the top of the page.
      if (!isAhead && element.contains(document.activeElement)) return;
      if (!isAhead) leave.current?.(element);
      startTransition(() => setNear(isAhead));
    };
    const handleFocusOut = (event: FocusEvent) => {
      if (!isAhead && !element.contains(event.relatedTarget as Node | null)) applyAhead();
    };
    element.addEventListener('focusout', handleFocusOut);
    const timer = window.setTimeout(() => {
      ahead = observe(AHEAD, (isNear) => {
        isAhead = isNear;
        applyAhead();
      });
    }, AHEAD_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      element.removeEventListener('focusout', handleFocusOut);
      nearby.disconnect();
      ahead?.disconnect();
      if (needed) return;
      leave.current?.(element);
      setNear(false);
    };
  }, []);
  return [ref, near] as const;
}
