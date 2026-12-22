import { useRef, useEffect, useLayoutEffect, useImperativeHandle } from 'react';
import type { ReactNode, RefObject } from 'react';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import { NavigationScrollKeyContext } from '@/components/common/navigationScrollKeyContext';
import OverlayScrollbar from '@/components/common/OverlayScrollbar';
import { useNavigationStore } from '@/store/useNavigationStore';

const HOLD_SPACER_FRAMES = 30;

interface ScrollAreaProps {
  children: ReactNode;
  className?: string;
  topOffset?: number;
  resetOnKeyChange?: unknown;
  navigationScrollKey?: number;
  navigationActive?: boolean;
  viewportRef?: RefObject<HTMLDivElement | null>;
}

export default function ScrollArea({
  children,
  className,
  topOffset = 0,
  resetOnKeyChange,
  navigationScrollKey,
  navigationActive = true,
  viewportRef: externalViewportRef,
}: ScrollAreaProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(
    externalViewportRef,
    () => viewportRef.current,
    [],
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  const resetStateRef = useRef<{ initialized: boolean; key: unknown }>({
    initialized: false,
    key: undefined,
  });

  useEffect(() => {
    if (navigationScrollKey !== undefined) return;
    if (viewportRef.current) {
      // Activity resumes effects without remounting the retained scroll viewport.
      if (
        !resetStateRef.current.initialized ||
        !Object.is(resetStateRef.current.key, resetOnKeyChange)
      ) {
        viewportRef.current.scrollTop = 0;
        resetStateRef.current = { initialized: true, key: resetOnKeyChange };
      }
    }
  }, [resetOnKeyChange, navigationScrollKey]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    const spacer = spacerRef.current;
    if (navigationScrollKey === undefined || !navigationActive || !viewport || !content || !spacer)
      return;
    const top = useNavigationStore.getState().scrollPositions[navigationScrollKey] ?? 0;
    let position = top;
    let restoring = true;
    viewport.setAttribute('data-navigation-scroll-restoring', '');
    const observer = new ResizeObserver(restore);
    // Lists reach their full height a few frames after they mount. Until then a spacer keeps
    // the old position scrollable, so the page (and its scrolled header) never shows the top.
    let holdSpacer = true;
    function restore() {
      if (!restoring || !viewport || !content || !spacer) return;
      const missing =
        holdSpacer && top > 0 ? top + viewport.clientHeight - content.offsetHeight : 0;
      spacer.style.height = missing > 0 ? `${missing}px` : '';
      viewport.scrollTop = top;
      if (missing <= 0 && Math.abs(viewport.scrollTop - top) < 1) stopRestoring();
    }
    function stopRestoring() {
      if (!restoring) return;
      restoring = false;
      observer.disconnect();
      viewport?.removeAttribute('data-navigation-scroll-restoring');
      releaseSpacer();
    }
    let spacerFrame = 0;
    function releaseSpacer() {
      cancelAnimationFrame(spacerFrame);
      holdSpacer = false;
      if (spacer) spacer.style.height = '';
    }
    const recordPosition = () => {
      if (!restoring && viewport.clientHeight > 0) position = viewport.scrollTop;
    };
    // Data and virtual-list measurements may arrive after the retained page is revealed.
    observer.observe(viewport);
    observer.observe(content);
    restore();
    if (restoring) {
      // Content that never grows back (the list got shorter) settles at its real end instead.
      let frames = 0;
      const tick = () => {
        if (++frames < HOLD_SPACER_FRAMES) spacerFrame = requestAnimationFrame(tick);
        else {
          releaseSpacer();
          restore();
        }
      };
      spacerFrame = requestAnimationFrame(tick);
    }
    viewport.addEventListener('wheel', stopRestoring, { passive: true });
    viewport.addEventListener('pointerdown', stopRestoring);
    viewport.addEventListener('keydown', stopRestoring);
    viewport.addEventListener('scroll', recordPosition, { passive: true });
    return () => {
      releaseSpacer();
      observer.disconnect();
      viewport.removeAttribute('data-navigation-scroll-restoring');
      viewport.removeEventListener('wheel', stopRestoring);
      viewport.removeEventListener('pointerdown', stopRestoring);
      viewport.removeEventListener('keydown', stopRestoring);
      viewport.removeEventListener('scroll', recordPosition);
      const navigation = useNavigationStore.getState();
      const visibleKey =
        navigation.activeOverlay?.scrollKey ??
        navigation.activePlaylistDetail?.scrollKey ??
        navigation.scrollKey;
      // Navigation already captured departing views before their layout could collapse.
      if (visibleKey === navigationScrollKey) {
        navigation.saveScrollPosition(navigationScrollKey, restoring ? top : position);
      }
    };
  }, [navigationScrollKey, navigationActive]);

  return (
    <div className={clsx('relative overflow-hidden flex-1 flex flex-col min-h-0', className)}>
      <motion.div
        ref={viewportRef}
        layoutScroll
        data-scroll-viewport
        data-navigation-scroll-key={navigationScrollKey}
        className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden scrollbar-hidden"
      >
        <div ref={contentRef} className="relative isolate">
          <NavigationScrollKeyContext value={navigationScrollKey}>
            {children}
          </NavigationScrollKeyContext>
        </div>
        <div ref={spacerRef} aria-hidden="true" />
      </motion.div>

      <OverlayScrollbar
        viewportRef={viewportRef}
        appearance="content"
        // The content queue panel overlays the right edge; keep the bar beside it.
        style={{
          top: `max(${topOffset}px, var(--compact-header-bottom, 0px), var(--shared-song-header-bottom, 0px))`,
          right: 'var(--queue-inset, 0px)',
          zIndex: 50,
        }}
      />
    </div>
  );
}
