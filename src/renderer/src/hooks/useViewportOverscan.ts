import { useEffect, useLayoutEffect, useMemo, useState } from 'react';

const DEFAULT_VIEWPORT_MULTIPLIER = 0.75;
// Rows beyond the viewport mount after the page's entry animation instead of stalling it.
const PRERENDER_DELAY_MS = 700;
// About three song rows.
const BATCH_PX = 160;

/** 让虚拟列表的预渲染范围随实际滚动视口高度变化，并让该视口在合成线程上滚动。 */
export function useViewportOverscan(
  scrollParent: HTMLElement | null,
  viewportMultiplier = DEFAULT_VIEWPORT_MULTIPLIER,
) {
  const [overscan, setOverscan] = useState(0);

  // Stays set when the list leaves: another list may share the viewport.
  useLayoutEffect(() => scrollParent?.setAttribute('data-virtual-scroll', ''), [scrollParent]);

  useEffect(() => {
    if (!scrollParent) return;

    const update = () => {
      const nextOverscan = Math.round(scrollParent.clientHeight * viewportMultiplier);
      setOverscan((current) => (current === nextOverscan ? current : nextOverscan));
    };

    const observer = new ResizeObserver(update);
    const timer = window.setTimeout(() => observer.observe(scrollParent), PRERENDER_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [scrollParent, viewportMultiplier]);

  // The list only adds its `overscan` once every row it has is in view, so scrolling on the compositor
  // would run past them. `increaseViewportBy` keeps the rows ahead, added in small batches.
  return useMemo(
    () => ({ increaseViewportBy: overscan, overscan: overscan && BATCH_PX }),
    [overscan],
  );
}
