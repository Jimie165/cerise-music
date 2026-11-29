import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ScrollHeaderBackdrop from '@/components/common/ScrollHeaderBackdrop';

const sharedRows = new WeakMap<HTMLElement, HTMLElement>();

export default function StickySongListHeader({
  scrollParent,
  className,
  style,
  children,
}: {
  scrollParent: HTMLElement | null;
  className: string;
  style: CSSProperties;
  children: ReactNode;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  // Keep the same portal container so sorting controls retain their DOM and React state.
  const [host] = useState(() => document.createElement('div'));

  useLayoutEffect(() => {
    const slot = slotRef.current;
    const list = slot?.parentElement;
    if (!slot || !list) return;
    let target: HTMLElement | null = null;
    const trackHost = scrollParent?.parentElement;
    let frame: number | null = null;

    const moveTo = (parent: HTMLElement) => {
      if (host.parentElement === parent) return;
      const focused = document.activeElement;
      parent.append(host);
      if (focused instanceof HTMLElement && host.contains(focused)) {
        focused.focus({ preventScroll: true });
      }
    };
    const restore = () => {
      if (target && sharedRows.get(target) === host) {
        target.removeAttribute('data-shared-song-header');
        target.style.removeProperty('--shared-song-header-bottom');
        trackHost?.style.removeProperty('--shared-song-header-bottom');
        sharedRows.delete(target);
      }
      target = null;
      slot.style.height = '';
      host.removeAttribute('style');
      moveTo(slot);
    };
    moveTo(slot);
    if (!scrollParent) return () => host.remove();
    const compact = scrollParent.querySelector<HTMLElement>('[data-compact-page-header]');
    const pageHeader =
      compact ?? scrollParent.querySelector<HTMLElement>('[data-detail-scroll-header]');

    const measure = () => {
      frame = null;
      const viewport = scrollParent.getBoundingClientRect();
      const scale = viewport.height / scrollParent.offsetHeight;
      const inset = compact
        ? parseFloat(getComputedStyle(compact).top) + compact.offsetHeight
        : parseFloat(getComputedStyle(slot).top);
      if (compact) slot.style.top = `${inset}px`;
      const line = viewport.top + (inset + scrollParent.clientTop) * scale;
      const bounds = list.getBoundingClientRect();
      const height = host.offsetHeight;
      const pinned =
        scrollParent.scrollTop > 0 &&
        height > 0 &&
        bounds.top < line &&
        bounds.bottom >= line + height * scale;
      const header = pinned ? pageHeader : null;
      if (target && target !== header) restore();
      host.toggleAttribute('data-local-song-header', pinned && !header);
      if (!header || !scale) return;

      const slotBounds = slot.getBoundingClientRect();
      const headerBounds = header.getBoundingClientRect();
      const scaleX = viewport.width / scrollParent.offsetWidth;
      if (!scaleX) return;
      const bottom = `${inset + height}px`;
      // Preserve the list geometry while its header is drawn in the page's foreground.
      slot.style.height = `${height}px`;
      Object.assign(host.style, {
        position: 'absolute',
        top: `${(slotBounds.top - headerBounds.top) / scale}px`,
        left: `${(slotBounds.left - headerBounds.left) / scaleX}px`,
        width: `${slotBounds.width / scaleX}px`,
        pointerEvents: 'auto',
      });
      target = header;
      sharedRows.set(header, host);
      header.setAttribute('data-shared-song-header', '');
      header.style.setProperty('--shared-song-header-bottom', bottom);
      trackHost?.style.setProperty('--shared-song-header-bottom', bottom);
      moveTo(header);
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(host);
    observer.observe(list);
    observer.observe(scrollParent);
    if (pageHeader) observer.observe(pageHeader);
    scrollParent.addEventListener('scroll', schedule, { passive: true });
    schedule();
    return () => {
      observer.disconnect();
      scrollParent.removeEventListener('scroll', schedule);
      if (frame !== null) cancelAnimationFrame(frame);
      restore();
      slot.style.top = '';
      host.remove();
    };
  }, [host, scrollParent]);

  return (
    <div ref={slotRef} className="song-list-sticky-header sticky z-45">
      {createPortal(
        <div className={className} style={style}>
          <ScrollHeaderBackdrop className="local-song-header-backdrop bg-surface/60 dark:bg-surface/35" />
          {children}
        </div>,
        host,
      )}
    </div>
  );
}
