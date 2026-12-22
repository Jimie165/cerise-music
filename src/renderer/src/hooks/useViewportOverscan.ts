import { useEffect, useMemo, useState } from 'react';

const DEFAULT_VIEWPORT_MULTIPLIER = 0.75;
// Rows beyond the viewport mount after the page's entry animation instead of stalling it.
const PRERENDER_DELAY_MS = 700;

/** 让虚拟列表的预渲染范围随实际滚动视口高度变化。 */
export function useViewportOverscan(
  scrollParent: HTMLElement | null,
  viewportMultiplier = DEFAULT_VIEWPORT_MULTIPLIER,
) {
  const [overscan, setOverscan] = useState(0);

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

  return useMemo(() => ({ main: overscan, reverse: overscan }), [overscan]);
}
