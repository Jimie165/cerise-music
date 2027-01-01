import type { HTMLMotionProps, Transition } from 'framer-motion';
import { useThemeStore } from '@/store/useThemeStore';

export function getLoadedCoverPreview(
  container: HTMLElement | null | undefined,
): string | undefined {
  const image = container?.querySelector<HTMLImageElement>('img[data-cover-loaded]');
  return image?.complete && image.naturalWidth ? image.currentSrc : undefined;
}

export const viewTransition: Transition = {
  type: 'tween',
  duration: 0.24,
  ease: [0.22, 1, 0.36, 1],
};

// Tab changes replace content without moving the surrounding chrome.
export const viewMotion = {
  initial: { opacity: 0 },
  animate: { opacity: 1, pointerEvents: 'auto' },
  exit: { opacity: 0, pointerEvents: 'none', transition: { duration: 0.16 } },
  transition: viewTransition,
} satisfies HTMLMotionProps<'div'>;

export const pageMotion = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0, pointerEvents: 'auto' },
  exit: { opacity: 0, y: -20, pointerEvents: 'none' },
  transition: { duration: 0.2, ease: 'easeOut' },
} satisfies HTMLMotionProps<'div'>;

const reducedPageMotion = {
  ...pageMotion,
  initial: { ...pageMotion.initial, y: 0 },
  exit: { ...pageMotion.exit, y: 0 },
};

/** Page motion for the current setting: with reduced motion, pages only fade. */
export function getPageMotion() {
  return useThemeStore.getState().reducedMotion ? reducedPageMotion : pageMotion;
}

/**
 * Exit of a page that a detail covers: it takes as long as any page change, but is never seen
 * through the detail fading out above it. Its unseen movement is what takes that time, so it
 * stays with reduced motion.
 */
export const coveredPageExit = {
  ...pageMotion.exit,
  transition: { ...pageMotion.transition, opacity: { duration: 0 } },
};

export const detailTransition: Transition = {
  type: 'tween',
  duration: 0.4,
  ease: [0.22, 1, 0.36, 1],
};

const SMOOTH_FRAME_MS = 34;
const MAX_MOUNT_WAIT_MS = 150;

/**
 * Run once a newly mounted page has painted and frames arrive on time again. Entry animations
 * cover most of their distance in the first frames, so one started during the mount is skipped.
 */
export function afterMountSettles(callback: () => void): () => void {
  const start = performance.now();
  let previous = Infinity;
  const tick = (now: number) => {
    const elapsed = now - previous;
    if ((elapsed > 0 && elapsed < SMOOTH_FRAME_MS) || now - start > MAX_MOUNT_WAIT_MS) {
      callback();
      return;
    }
    previous = now;
    frame = requestAnimationFrame(tick);
  };
  let frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

export interface CoverTransitionFrame {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: number;
}

export interface CoverTransitionSource {
  coverId: string;
  top: number;
  right: number;
  bottom: number;
  left: number;
  frame?: CoverTransitionFrame;
  images?: {
    src: string;
    left: number;
    top: number;
    width: number;
    height: number;
  }[];
  flight?: {
    direction: 'enter' | 'return';
    from: CoverTransitionFrame;
    to: CoverTransitionFrame;
    scroll?: { top: number; left: number };
    completed?: boolean;
    ready?: boolean;
    clipPath?: string;
    handedOff?: boolean;
  };
}

/**
 * Capture the clicked cover before navigation, in content-viewport percentages. `card` is the
 * cover itself, an element inside it, or a card that contains it.
 */
export function getCoverTransitionSource(
  card: HTMLElement,
  visualCover?: HTMLElement,
): CoverTransitionSource | undefined {
  const cover =
    visualCover ??
    card.closest<HTMLElement>('[data-transition-cover]') ??
    card.querySelector<HTMLElement>('[data-transition-cover]');
  const viewport = card.closest<HTMLElement>('[data-main-content-query]');
  const coverId = cover?.dataset.transitionCover ?? cover?.dataset.movingCover;
  if (!cover || !coverId || !viewport) return;
  const bounds = cover.getBoundingClientRect();
  const container = viewport.getBoundingClientRect();
  if (container.width <= 0 || container.height <= 0 || bounds.width <= 0 || bounds.height <= 0)
    return;
  const percent = (value: number) => Math.max(0, Math.min(100, value * 100));
  return {
    coverId,
    frame: getCoverFrame(cover),
    top: percent((bounds.top - container.top) / container.height),
    right: percent((container.right - bounds.right) / container.width),
    bottom: percent((container.bottom - bounds.bottom) / container.height),
    left: percent((bounds.left - container.left) / container.width),
    images: Array.from(
      (cover.querySelector('[data-shared-cover-snapshot]') ?? cover).querySelectorAll('img'),
    )
      .filter((image) => image.complete && image.naturalWidth > 0 && image.currentSrc)
      .map((image) => {
        const imageBounds = image.getBoundingClientRect();
        return {
          src: image.currentSrc,
          left: ((imageBounds.left - bounds.left) / bounds.width) * 100,
          top: ((imageBounds.top - bounds.top) / bounds.height) * 100,
          width: (imageBounds.width / bounds.width) * 100,
          height: (imageBounds.height / bounds.height) * 100,
        };
      }),
  };
}

export function getCoverFrame(element: HTMLElement): CoverTransitionFrame {
  const bounds = element.getBoundingClientRect();
  const radius = getComputedStyle(element).borderTopLeftRadius;
  const size = Math.min(bounds.width, bounds.height);
  const value = Number.parseFloat(radius) || 0;
  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
    borderRadius: Math.min(size / 2, radius.endsWith('%') ? (size * value) / 100 : value),
  };
}

/** Capture native cover bounds and loaded artwork before navigation removes the detail. */
export function captureReturnCover(source?: CoverTransitionSource): CoverTransitionSource | null {
  if (!source || typeof document === 'undefined' || useThemeStore.getState().reducedMotion)
    return null;
  const covers = Array.from(
    document.querySelectorAll<HTMLElement>('[data-transition-cover]'),
  ).filter((element) => element.dataset.transitionCover === source.coverId);
  const detail = covers.findLast((element) => element.hasAttribute('data-cover-detail'));
  if (!detail) return null;
  const movingCover = Array.from(
    document.querySelectorAll<HTMLElement>('[data-moving-cover]'),
  ).find(
    (element) =>
      element.dataset.movingCover === source.coverId &&
      element.closest('[data-cover-transition-active]') &&
      getComputedStyle(element).visibility !== 'hidden',
  );
  const snapshot = getCoverTransitionSource(detail, movingCover);
  if (!snapshot?.images?.length || !snapshot.frame) return null;

  // Stacked pages can repeat a cover; the topmost copy belongs to the page being revealed.
  const target = covers.findLast((element) => !element.hasAttribute('data-cover-detail'));
  const scrollViewport = target?.closest<HTMLElement>('[data-scroll-viewport]');
  if (!target || !scrollViewport) return null;
  const frame = getCoverFrame(target);
  const hasLayout = frame.width > 0 && frame.height > 0;
  const bounds = scrollViewport.getBoundingClientRect();
  if (
    hasLayout &&
    (frame.top + frame.height <= bounds.top ||
      frame.top >= bounds.bottom ||
      frame.left + frame.width <= bounds.left ||
      frame.left >= bounds.right)
  )
    return null;
  // A covered detail may get its layout back only after it becomes the top overlay.
  const destination = hasLayout ? frame : source.frame;
  if (!destination) return null;
  snapshot.flight = {
    direction: 'return',
    from: snapshot.frame,
    to: destination,
    scroll: { top: scrollViewport.scrollTop, left: scrollViewport.scrollLeft },
  };
  const viewport = detail
    .closest<HTMLElement>('[data-main-content-query]')
    ?.getBoundingClientRect();
  if (viewport && viewport.width > 0 && viewport.height > 0) {
    const percent = (value: number) => Math.max(0, Math.min(100, value * 100));
    const top = percent((destination.top - viewport.top) / viewport.height);
    const right = percent((viewport.right - destination.left - destination.width) / viewport.width);
    const bottom = percent(
      (viewport.bottom - destination.top - destination.height) / viewport.height,
    );
    const left = percent((destination.left - viewport.left) / viewport.width);
    snapshot.flight.clipPath = `inset(${top}% ${right}% ${bottom}% ${left}% round ${destination.borderRadius}px)`;
  }
  return snapshot;
}

export function getDetailMotion(
  source?: CoverTransitionSource,
  returnSource?: CoverTransitionSource | null,
) {
  if (useThemeStore.getState().reducedMotion) return viewMotion;
  // Match the source silhouette so circular avatars don't reveal rectangular page corners.
  const radius = source?.frame?.borderRadius ?? 16;
  const closed = source
    ? {
        x: '0%',
        clipPath: `inset(${source.top}% ${source.right}% ${source.bottom}% ${source.left}% round ${radius}px)`,
      }
    : { x: '100%', clipPath: 'inset(0% 0% 0% 0% round 0px)' };
  return {
    initial: closed,
    animate: { x: '0%', clipPath: 'inset(0% 0% 0% 0% round 0px)' },
    exit:
      source &&
      returnSource?.coverId === source.coverId &&
      returnSource.flight?.direction === 'return' &&
      returnSource.flight.clipPath
        ? { x: '0%', clipPath: returnSource.flight.clipPath }
        : closed,
    transition: detailTransition,
  };
}

export interface DetailStackExitContext {
  destination: string;
  coverTransition: CoverTransitionSource | null;
}

export function getDetailStackExitMotion(
  covered: boolean,
  destination: string,
  source: CoverTransitionSource | undefined,
  context: DetailStackExitContext,
) {
  // Only the top layer is seen leaving; the ones it covers must not show through it.
  if (covered) return { opacity: 0, transition: { duration: 0 } };
  if (context.destination !== destination) {
    return {
      ...getPageMotion().exit,
      x: '0%',
      clipPath: 'inset(0% 0% 0% 0% round 0px)',
      transition: pageMotion.transition,
    };
  }
  const returnSource = context.coverTransition;
  const motion = getDetailMotion(
    returnSource?.coverId === source?.coverId ? source : undefined,
    returnSource,
  );
  return { ...motion.exit, transition: motion.transition };
}
