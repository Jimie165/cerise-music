import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  getOverlayScrollbarGeometry,
  getWheelDelta,
} from '@/components/common/overlayScrollbarGeometry';
import { OverlayScrollbarScroll } from '@/components/common/overlayScrollbarScroll';
import { blendOverlayScrollbar } from '@/components/common/overlayScrollbarBlend';

interface OverlayScrollbarProps {
  enabled?: boolean;
  /** `immersive`: white thumb over the now-playing artwork; `content`: follows the page theme. */
  appearance?: 'immersive' | 'content';
  /** `discrete` smooths wheel steps and leaves precision and horizontal input to Chromium. */
  smoothWheel?: boolean | 'discrete';
  viewportRef: RefObject<HTMLElement | null>;
  style?: CSSProperties;
  onUserScroll?: (delta: number) => void;
  virtual?: {
    height: number;
    offset: number;
    getOffset?: () => number;
    subscribe?: (listener: () => void) => () => void;
    onScrollTo: (offset: number, behavior: ScrollBehavior) => void;
    onWheel: (delta: number) => void;
  };
}

function isDiscreteWheel(event: WheelEvent) {
  // Chromium also reports notched mice in pixels. Small or fractional pixel deltas
  // are usually precision input and should keep their native momentum.
  return event.deltaMode !== 0 || (Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 40);
}

function canScrollVertically(element: HTMLElement, delta: number) {
  return delta < 0
    ? element.scrollTop > 0
    : element.scrollTop < element.scrollHeight - element.clientHeight - 1;
}

function belongsToNestedScroller(event: WheelEvent, viewport: HTMLElement) {
  for (const target of event.composedPath()) {
    if (target === viewport) break;
    if (!(target instanceof HTMLElement) || target.scrollHeight <= target.clientHeight) continue;
    const style = getComputedStyle(target);
    if (
      /^(auto|scroll|overlay)$/.test(style.overflowY) &&
      (canScrollVertically(target, event.deltaY) || style.overscrollBehaviorY !== 'auto')
    ) {
      return true;
    }
  }
  return false;
}

export default function OverlayScrollbar({
  viewportRef,
  style,
  virtual,
  onUserScroll,
  enabled = true,
  appearance = 'immersive',
  smoothWheel = true,
}: OverlayScrollbarProps) {
  const reducedMotion = useReducedMotion();
  const [wheelScroll] = useState(() => new OverlayScrollbarScroll());
  const barRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef({ virtual, onUserScroll });
  const timerRef = useRef<number | null>(null);
  const dragRef = useRef<{ pointerId: number; y: number } | null>(null);
  // Viewport and bar clientHeight, refreshed by the ResizeObserver below where layout is already
  // clean. Reading them live forced a synchronous layout on every frame a virtual source scrolled.
  const heightsRef = useRef<{ viewport: number; bar: number } | null>(null);
  useLayoutEffect(() => {
    sourceRef.current = { virtual, onUserScroll };
  }, [virtual, onUserScroll]);
  const metrics = useCallback(() => {
    const viewport = viewportRef.current;
    const source = sourceRef.current.virtual;
    const cached = heightsRef.current;
    const height = cached?.viewport ?? viewport?.clientHeight ?? 0;
    const total = source?.height ?? viewport?.scrollHeight ?? 0;
    return getOverlayScrollbarGeometry(
      height,
      total,
      source?.getOffset?.() ?? source?.offset ?? viewport?.scrollTop ?? 0,
      cached?.bar ?? barRef.current?.clientHeight ?? height,
    );
  }, [viewportRef]);
  const update = useCallback(() => {
    const bar = barRef.current;
    const thumb = thumbRef.current;
    if (!bar || !thumb) return;
    const value = metrics();
    bar.hidden = !enabled || value.max <= 0;
    thumb.style.height = `${value.thumbHeight}px`;
    thumb.style.transform = `translateY(${value.max > 0 ? (Math.max(0, Math.min(value.max, value.offset)) / value.max) * (value.height - value.thumbHeight) : 0}px)`;
  }, [enabled, metrics]);
  const show = useCallback(() => {
    barRef.current?.setAttribute('data-scrolling', '');
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(
      () => barRef.current?.removeAttribute('data-scrolling'),
      1000,
    );
  }, []);
  const scrollTo = (offset: number, behavior: ScrollBehavior = 'instant') => {
    wheelScroll.cancel();
    const source = sourceRef.current;
    const value = metrics();
    const target = Math.max(0, Math.min(value.max, offset));
    if (source.virtual) source.virtual.onScrollTo(target, behavior);
    else if (viewportRef.current) {
      source.onUserScroll?.(target - value.offset);
      // 虚拟列表的向上测量补偿会打断原生 smooth，逐帧从实际位置继续推进。
      if (behavior === 'smooth') wheelScroll.moveTo(viewportRef.current, target);
      else viewportRef.current.scrollTo({ top: target, behavior });
    }
    update();
    show();
  };
  useLayoutEffect(update, [update, virtual?.height, virtual?.offset]);
  const subscribe = virtual?.subscribe;
  useEffect(() => subscribe?.(update), [update, subscribe]);
  useEffect(() => {
    const viewport = viewportRef.current;
    const bar = barRef.current;
    if (!viewport || !bar) return;
    const thumb = thumbRef.current;
    const clearBlend =
      appearance === 'immersive' && thumb ? blendOverlayScrollbar(bar, thumb, viewport) : undefined;
    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented) return;
      if (
        !event.cancelable ||
        event.ctrlKey ||
        !event.deltaY ||
        (smoothWheel === 'discrete' &&
          (event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)))
      ) {
        wheelScroll.cancel();
        return;
      }
      const overBar = event.currentTarget === bar;
      const useEasing =
        smoothWheel && !reducedMotion && (smoothWheel !== 'discrete' || isDiscreteWheel(event));
      if (
        !overBar &&
        (!useEasing ||
          (smoothWheel === 'discrete' &&
            (belongsToNestedScroller(event, viewport) ||
              !canScrollVertically(viewport, event.deltaY))))
      ) {
        wheelScroll.cancel();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const delta = getWheelDelta(event.deltaY, event.deltaMode, viewport.clientHeight);
      if (!useEasing) {
        // The bar overlays the viewport, so wheel input over it must be forwarded by hand.
        wheelScroll.cancel();
        const source = sourceRef.current;
        if (source.virtual) source.virtual.onScrollTo(metrics().offset + delta, 'instant');
        else {
          source.onUserScroll?.(delta);
          viewport.scrollBy({ top: delta, behavior: 'instant' });
        }
        show();
        return;
      }
      const source = sourceRef.current;
      if (source.virtual) source.virtual.onWheel(event.deltaY * (event.deltaMode === 0 ? 1 : 50));
      else {
        source.onUserScroll?.(delta);
        wheelScroll.moveBy(viewport, delta);
      }
      update();
      show();
    };
    // Fires on observe and after every size change, before paint, so the cache is never stale
    // in a painted frame.
    const observer = new ResizeObserver(() => {
      heightsRef.current = { viewport: viewport.clientHeight, bar: bar.clientHeight };
      update();
    });
    // Border box, so padding changes (part of clientHeight) also refresh the cache.
    observer.observe(viewport, { box: 'border-box' });
    observer.observe(bar, { box: 'border-box' });
    if (viewport.firstElementChild) {
      observer.observe(viewport.firstElementChild);
      for (const child of viewport.firstElementChild.children) observer.observe(child);
    }
    const cancelWheelScroll = () => wheelScroll.cancel();
    const onScroll = () => {
      update();
      if (smoothWheel !== true) show();
    };
    viewport.addEventListener('pointerdown', cancelWheelScroll);
    viewport.addEventListener('keydown', cancelWheelScroll);
    viewport.addEventListener('touchstart', cancelWheelScroll, { passive: true });
    viewport.addEventListener('scroll', onScroll, { passive: true });
    if (smoothWheel) viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('touchmove', show, { passive: true });
    bar.addEventListener('wheel', onWheel, { passive: false });
    update();
    return () => {
      clearBlend?.();
      observer.disconnect();
      heightsRef.current = null;
      wheelScroll.cancel();
      viewport.removeEventListener('pointerdown', cancelWheelScroll);
      viewport.removeEventListener('keydown', cancelWheelScroll);
      viewport.removeEventListener('touchstart', cancelWheelScroll);
      viewport.removeEventListener('scroll', onScroll);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchmove', show);
      bar.removeEventListener('wheel', onWheel);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      dragRef.current = null;
    };
  }, [appearance, metrics, reducedMotion, show, update, viewportRef, wheelScroll, smoothWheel]);
  const finishDrag = () => {
    dragRef.current = null;
    barRef.current?.removeAttribute('data-dragging');
    show();
  };
  return (
    <div
      ref={barRef}
      data-appearance={appearance}
      className="overlay-scrollbar z-30"
      style={style}
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget || !event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const value = metrics();
        const travel = value.height - value.thumbHeight;
        if (travel > 0)
          scrollTo(
            ((event.clientY -
              event.currentTarget.getBoundingClientRect().top -
              value.thumbHeight / 2) /
              travel) *
              value.max,
            reducedMotion ? 'instant' : 'smooth',
          );
      }}
    >
      <div
        ref={thumbRef}
        className="overlay-scrollbar-thumb"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          scrollTo(metrics().offset);
          dragRef.current = { pointerId: event.pointerId, y: event.clientY };
          barRef.current?.setAttribute('data-dragging', '');
          event.currentTarget.setPointerCapture(event.pointerId);
          show();
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (drag?.pointerId === event.pointerId) {
            const value = metrics();
            const travel = value.height - value.thumbHeight;
            const delta = (event.clientY - drag.y) * (travel > 0 ? value.max / travel : 0);
            drag.y = event.clientY;
            scrollTo(value.offset + delta);
          }
        }}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
      />
    </div>
  );
}
