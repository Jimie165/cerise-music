import { createContext, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';
import type { GlassAppearance } from '@/utils/liquidGlass';

// Readback waits until scrolling/layout settles. Surfaces share one GPU readback queue.
const SETTLE_MS = 180;
let captureQueue: Promise<void> = Promise.resolve();
const SAMPLE_GAP = 4;
const SAMPLE_HEIGHT = 8;
// Quantized so imperceptible changes do not restart the tone transition.
const LUMINANCE_STEPS = 50;
const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"]';

export interface GlassBackdrop {
  luminance: number;
  appearance: GlassAppearance;
}

/** Sampled backdrop of the enclosing floating glass surface; null until sampled. */
export const GlassBackdropContext = createContext<GlassBackdrop | null>(null);

function nextBackdrop(previous: GlassBackdrop | null, luminance: number): GlassBackdrop {
  // Hysteresis around mid-grey so the appearance does not flicker on balanced content.
  const appearance =
    luminance > 0.54
      ? 'light'
      : luminance < 0.46
        ? 'dark'
        : (previous?.appearance ?? (luminance >= 0.5 ? 'light' : 'dark'));
  return previous?.luminance === luminance && previous.appearance === appearance
    ? previous
    : { luminance, appearance };
}

function pageAppearance(): GlassAppearance {
  const root = document.querySelector('.app-shell-background')?.parentElement;
  const scheme = root?.style.colorScheme;
  const dark =
    scheme === 'dark' ||
    (scheme !== 'light' &&
      (root?.classList.contains('dark') || document.documentElement.classList.contains('dark')));
  return dark ? 'dark' : 'light';
}

/**
 * Adapt a floating bar to the content scrolling beneath it, after visual changes, without polling
 * or capturing during scrolling. Window chrome follows the page instead: see usePageAppearance.
 */
export function useBackdropLuminance(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
): GlassBackdrop {
  // Seeded from the page once; re-enabling (Now Playing closed) keeps the last reading until a
  // fresh sample, instead of snapping to the theme and back.
  const [backdrop, setBackdrop] = useState<GlassBackdrop>(() =>
    nextBackdrop(null, pageAppearance() === 'dark' ? 0 : 1),
  );
  useLayoutEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let version = 0;
    let timer = 0;
    let semanticAppearance: GlassAppearance | null = null;
    const sample = async (): Promise<void> => {
      const revision = version;
      const read = captureQueue.then(async () => {
        const element = ref.current;
        if (cancelled || revision !== version || !element || document.visibilityState !== 'visible')
          return null;
        // A modal scrim would be read as page content and tint the bar; retry once it has closed.
        if (document.querySelector(MODAL_SELECTOR)) {
          schedule();
          return null;
        }
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height) return null;
        // Small representative patches avoid transferring full-height/full-width strips.
        const x = Math.round(box.left + box.width / 2 - SAMPLE_HEIGHT / 2);
        const points = [
          { x, y: Math.round(box.top) - SAMPLE_GAP - SAMPLE_HEIGHT },
          { x, y: Math.round(box.bottom) + SAMPLE_GAP },
        ];
        const rects = points
          .map((point) => ({ ...point, width: SAMPLE_HEIGHT, height: SAMPLE_HEIGHT }))
          .filter(
            (rect) =>
              rect.x >= 0 &&
              rect.y >= 0 &&
              rect.x + rect.width <= window.innerWidth &&
              rect.y + rect.height <= window.innerHeight,
          );
        return rects.length ? window.cerise.sampleLuminance(rects) : null;
      });
      captureQueue = read.then(
        () => undefined,
        () => undefined,
      );
      try {
        const value = await read;
        if (!cancelled && revision === version && value !== null) {
          const luminance = Math.round(value * LUMINANCE_STEPS) / LUMINANCE_STEPS;
          setBackdrop((previous) => nextBackdrop(previous, luminance));
        }
      } catch (error) {
        if (!cancelled) console.warn('Backdrop sampling failed', error);
      }
    };
    const schedule = (): void => {
      ++version;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void sample(), SETTLE_MS);
    };
    // Observe semantic page/theme changes, not animation style writes on every frame.
    const updateTheme = (force = false): void => {
      const appearance = pageAppearance();
      if (!force && semanticAppearance === appearance) return;
      semanticAppearance = appearance;
      setBackdrop((previous) => nextBackdrop(previous, appearance === 'dark' ? 0 : 1));
    };
    const observer = new MutationObserver((records) => {
      // Ending a page transition must not overwrite the pixel correction already applied.
      // Dialog scroll lock writes the root style; it is not a theme change and must not reset the tone.
      const force = records.some(
        ({ target, attributeName }) =>
          (target !== document.documentElement || attributeName !== 'style') &&
          (attributeName === 'class' ||
            attributeName === 'style' ||
            attributeName === 'data-artwork-theme' ||
            (target instanceof Element &&
              attributeName !== null &&
              target.hasAttribute(attributeName))),
      );
      updateTheme(force);
      schedule();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
    const theme =
      ref.current?.closest('[data-artwork-theme]') ??
      document.querySelector('.app-shell-background')?.parentElement;
    if (theme)
      observer.observe(theme, {
        attributes: true,
        attributeFilter: [
          'class',
          'style',
          'data-artwork-theme',
          'data-navigation-updating',
          'data-artwork-updating',
        ],
      });
    const resize = new ResizeObserver(schedule);
    if (ref.current) resize.observe(ref.current);
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('focus', schedule);
    semanticAppearance = pageAppearance();
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      observer.disconnect();
      resize.disconnect();
      document.removeEventListener('scroll', schedule, { capture: true });
      document.removeEventListener('visibilitychange', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('focus', schedule);
    };
  }, [ref, enabled]);
  return backdrop;
}
