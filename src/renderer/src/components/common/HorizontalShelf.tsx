import { useTranslation } from 'react-i18next';
import { Children, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { NavigationScrollKeyContext } from '@/components/common/navigationScrollKeyContext';
import ShelfArrow from '@/components/common/ShelfArrow';
import { OverlayScrollbarScroll } from '@/components/common/overlayScrollbarScroll';
import { shelfContextMenus } from '@/hooks/menu/shelfContextMenus';
import '@/components/common/HorizontalShelf.css';
import '@/components/common/ShelfItems.css';
import { useThemeStore } from '@/store/useThemeStore';

// The previous arrow never goes closer than this to the sidebar.
const ARROW_EDGE = 6;

/** Horizontal positions per page scroll key, so a shelf returns together with its page. */
const shelfPositions = new Map<string, number>();

function shelfScrollBehavior(): ScrollBehavior {
  return useThemeStore.getState().reducedMotion ? 'instant' : 'smooth';
}

// Measure all dirty shelves before writing CSS variables for any of them.
type ShelfRead = () => (() => void) | undefined;
const pendingReads = new Set<ShelfRead>();
let frame = 0;
function scheduleShelfRead(read: ShelfRead) {
  pendingReads.add(read);
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const reads = [...pendingReads];
    pendingReads.clear();
    const writes = reads.map((measure) => measure());
    for (const write of writes) write?.();
  });
}

interface HorizontalShelfProps {
  label: string;
  children: ReactNode;
  className?: string;
  alignToCover?: boolean;
}

export default function HorizontalShelf({
  label,
  children,
  className = '',
  alignToCover = false,
}: HorizontalShelfProps) {
  const { t } = useTranslation();
  const viewport = useRef<HTMLDivElement>(null);
  const cancelShelfWheel = useRef<(() => void) | null>(null);
  const scheduleEdges = useRef<(() => void) | null>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  const scrollKey = useContext(NavigationScrollKeyContext);
  // A section can hold a song shelf and a card shelf under the same label.
  const positionKey = `${scrollKey}/${className}/${label}`;
  const hasItems = Children.count(children) > 0;
  useLayoutEffect(() => {
    const element = viewport.current;
    const shelf = element?.parentElement;
    if (scrollKey === undefined || !hasItems || !element || !shelf) return;
    const deferred = shelf.parentElement?.classList.contains('nearby-shelf');
    const restore = () => {
      // Scrolling a skipped subtree would force Chromium to lay out all of its cards.
      if (deferred && !element.checkVisibility({ contentVisibilityAuto: true })) {
        shelf.addEventListener('contentvisibilityautostatechange', restore);
        return;
      }
      if (deferred) shelf.removeEventListener('contentvisibilityautostatechange', restore);
      element.scrollTo({ left: shelfPositions.get(positionKey) ?? 0, behavior: 'instant' });
    };
    restore();
    if (!deferred) return;
    return () => shelf.removeEventListener('contentvisibilityautostatechange', restore);
  }, [scrollKey, positionKey, hasItems]);
  useLayoutEffect(() => {
    const element = viewport.current;
    const shelf = element?.parentElement;
    if (!element || !shelf) return;
    const scrollViewport = shelf.closest<HTMLElement>('[data-scroll-viewport]');
    const layoutParent = shelf.parentElement;
    const deferred = layoutParent?.classList.contains('nearby-shelf');
    let wheelTarget: number | null = null;
    const wheelScroll = new OverlayScrollbarScroll('left', () => {
      wheelTarget = null;
      element.removeAttribute('data-shelf-wheel-scrolling');
    });
    const cancelWheel = () => wheelScroll.cancel();
    cancelShelfWheel.current = cancelWheel;
    let geometryDirty = true;
    const measure = () => {
      if (deferred && !element.checkVisibility({ contentVisibilityAuto: true })) return;
      const { scrollLeft, clientWidth, scrollWidth } = element;
      const previous = scrollLeft > 2;
      const next = scrollLeft + clientWidth < scrollWidth - 2;
      const properties: [string, number][] = [];
      if (geometryDirty && clientWidth > 0) {
        const style = getComputedStyle(shelf);
        const sidebarInset = parseFloat(style.getPropertyValue('--navigation-inset')) || 0;
        const { left, right } = shelf.getBoundingClientRect();
        // A page can still be sliding in, so measure against its viewport, not the window.
        const bounds = (scrollViewport ?? shelf).getBoundingClientRect();
        if (scrollViewport) {
          // The negative end margin and right padding are equal. Adjust both by the gap
          // to the viewport edge, so the final right edge is known before the write.
          const paddingRight = parseFloat(getComputedStyle(element).paddingRight);
          properties.push(['--shelf-bleed-end', bounds.right - right + paddingRight]);
        }
        properties.push(['--shelf-arrow-start', sidebarInset + ARROW_EDGE - (left - bounds.left)]);
        const cover = alignToCover && element.querySelector<HTMLElement>('[data-shelf-cover]');
        if (cover) {
          properties.push([
            '--shelf-arrow-top',
            cover.getBoundingClientRect().top -
              element.getBoundingClientRect().top +
              cover.offsetHeight / 2,
          ]);
        }
      }
      geometryDirty = false;
      return () => {
        for (const [name, value] of properties) {
          // Layout rounding shifts the end bleed by a hair on every measurement. Writing that
          // would restyle every card, as they inherit the property.
          const current = parseFloat(shelf.style.getPropertyValue(name));
          if (!(Math.abs(current - value) < 0.1)) shelf.style.setProperty(name, `${value}px`);
        }
        setEdges((current) =>
          current.previous === previous && current.next === next ? current : { previous, next },
        );
      };
    };
    const scheduleGeometry = () => {
      cancelWheel();
      geometryDirty = true;
      scheduleShelfRead(measure);
    };
    if (deferred) shelf.addEventListener('contentvisibilityautostatechange', scheduleGeometry);
    scheduleEdges.current = () => scheduleShelfRead(measure);
    let parentWidth: number | undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries.find(({ target }) => target === layoutParent)?.contentRect.width;
      const widthChanged = width !== undefined && width !== parentWidth;
      if (width !== undefined) parentWidth = width;
      if (widthChanged || entries.some(({ target }) => target !== layoutParent)) scheduleGeometry();
    });
    observer.observe(element);
    // The queue can narrow the content column without changing the full-bleed shelf viewport.
    if (layoutParent) observer.observe(layoutParent);
    let first: Element | null = null;
    const updateItems = () => {
      const item = element.firstElementChild;
      if (first !== item) {
        if (first) observer.unobserve(first);
        first = item;
        if (first) observer.observe(first);
      }
      scheduleGeometry();
    };
    updateItems();
    const items = new MutationObserver(updateItems);
    items.observe(element, { childList: true });
    const onWheel = (event: WheelEvent) => {
      const delta = event.deltaY || event.deltaX;
      if (!event.shiftKey || event.ctrlKey || !delta || event.defaultPrevented || !event.cancelable)
        return;
      const item = element.firstElementChild;
      const max = element.scrollWidth - element.clientWidth;
      if (!item || max <= 0) return;
      const gap = parseFloat(getComputedStyle(element).columnGap);
      const stride = item.getBoundingClientRect().width + gap;
      if (!(stride > 0)) return;

      event.preventDefault();
      const position = wheelTarget ?? element.scrollLeft;
      // The end of the shelf can be a partial step. Move to the adjacent snap point.
      const column =
        delta > 0
          ? Math.floor((position + 0.5) / stride) + 1
          : Math.ceil((position - 0.5) / stride) - 1;
      const target = Math.max(0, Math.min(max, column * stride));
      if (target === position) return;
      if (shelfScrollBehavior() === 'instant') {
        cancelWheel();
        element.scrollTo({ left: target, behavior: 'instant' });
        return;
      }
      wheelTarget = target;
      element.setAttribute('data-shelf-wheel-scrolling', '');
      wheelScroll.moveTo(element, target);
    };
    // Only Shift+wheel needs a blocking listener. Vertical wheel input can scroll the page
    // on the compositor even while the pointer is over the shelf.
    let interceptWheel = false;
    const setWheelInterception = (intercept: boolean) => {
      if (intercept === interceptWheel) return;
      interceptWheel = intercept;
      if (intercept) element.addEventListener('wheel', onWheel, { passive: false });
      else element.removeEventListener('wheel', onWheel);
    };
    const syncWheelInterception = (event: KeyboardEvent | PointerEvent) => {
      setWheelInterception(event.shiftKey && !event.ctrlKey);
    };
    const observeWheel = (event: WheelEvent) => {
      const shiftScroll = event.shiftKey && !event.ctrlKey;
      setWheelInterception(shiftScroll);
      if (!shiftScroll) cancelWheel();
    };
    const releaseWheel = () => setWheelInterception(false);
    window.addEventListener('keydown', syncWheelInterception, true);
    window.addEventListener('keyup', syncWheelInterception, true);
    window.addEventListener('blur', releaseWheel);
    element.addEventListener('pointerenter', syncWheelInterception);
    element.addEventListener('wheel', observeWheel, { passive: true });
    element.addEventListener('pointerdown', cancelWheel);
    return () => {
      window.removeEventListener('keydown', syncWheelInterception, true);
      window.removeEventListener('keyup', syncWheelInterception, true);
      window.removeEventListener('blur', releaseWheel);
      element.removeEventListener('pointerenter', syncWheelInterception);
      element.removeEventListener('wheel', observeWheel);
      element.removeEventListener('pointerdown', cancelWheel);
      releaseWheel();
      cancelWheel();
      cancelShelfWheel.current = null;
      observer.disconnect();
      items.disconnect();
      pendingReads.delete(measure);
      if (deferred) shelf.removeEventListener('contentvisibilityautostatechange', scheduleGeometry);
      scheduleEdges.current = null;
    };
  }, [alignToCover]);

  const move = (direction: number) => {
    const element = viewport.current;
    const item = element?.firstElementChild;
    if (!element || !item) return;
    const style = getComputedStyle(element);
    // The full-bleed viewport includes space beneath the sidebar and queue.
    // Advance by whole columns within the unobscured content area so none are skipped.
    const contentWidth =
      element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const gap = parseFloat(style.columnGap);
    const stride = item.getBoundingClientRect().width + gap;
    const columns = Math.max(1, Math.floor((contentWidth + gap + 1) / stride));
    cancelShelfWheel.current?.();
    element.scrollBy({
      left: direction * columns * stride,
      behavior: shelfScrollBehavior(),
    });
  };

  return (
    <section aria-label={label} className={`horizontal-shelf ${className}`}>
      <div
        ref={viewport}
        role="presentation"
        className="horizontal-shelf-viewport"
        onScroll={({ currentTarget }) => {
          scheduleEdges.current?.();
          // A page being hidden reads as scrolled to the start.
          if (scrollKey !== undefined && currentTarget.clientWidth > 0)
            shelfPositions.set(positionKey, currentTarget.scrollLeft);
        }}
        onContextMenu={(event) => {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          const target = event.target.closest<HTMLElement>('[data-music-context-target]');
          if (target && event.currentTarget.contains(target))
            shelfContextMenus.get(target)?.(event);
        }}
        onKeyDown={(event) => {
          if (
            event.target !== event.currentTarget ||
            !['ArrowLeft', 'ArrowRight'].includes(event.key)
          )
            return;
          event.preventDefault();
          move(event.key === 'ArrowLeft' ? -1 : 1);
        }}
      >
        {children}
      </div>
      <ShelfArrow
        direction="previous"
        aria-label={t('shelf.scrollLeft', { label })}
        disabled={!edges.previous}
        onClick={() => move(-1)}
        className="horizontal-shelf-arrow horizontal-shelf-previous"
      />
      <ShelfArrow
        direction="next"
        aria-label={t('shelf.scrollRight', { label })}
        disabled={!edges.next}
        onClick={() => move(1)}
        className="horizontal-shelf-arrow horizontal-shelf-next"
      />
    </section>
  );
}
