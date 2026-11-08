import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import '@/components/common/HorizontalShelf.css';
import '@/components/common/ShelfItems.css';

// The arrows never go closer than this to the sidebar or to the window/queue edge.
const ARROW_EDGE = 6;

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
  const viewport = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  const update = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const shelf = element.parentElement;
    if (shelf) {
      const style = getComputedStyle(shelf);
      const sidebarInset = parseFloat(style.getPropertyValue('--navigation-inset')) || 0;
      const queueInset = parseFloat(style.getPropertyValue('--queue-inset')) || 0;
      const scrollViewport = element.closest<HTMLElement>('[data-scroll-viewport]');
      if (scrollViewport) {
        // Page gutters vary with window width; extend to the actual viewport edge.
        const contentRight =
          shelf.getBoundingClientRect().right - parseFloat(getComputedStyle(element).paddingRight);
        shelf.style.setProperty(
          '--shelf-bleed-end',
          `${scrollViewport.getBoundingClientRect().right - contentRight}px`,
        );
      }
      // Updating the bleed changes the shelf's bounds. Place arrows from the resulting
      // layout, even when its final width is unchanged and no further resize is delivered.
      const shelfRect = shelf.getBoundingClientRect();
      shelf.style.setProperty(
        '--shelf-arrow-start',
        `${sidebarInset + ARROW_EDGE - shelfRect.left}px`,
      );
      shelf.style.setProperty(
        '--shelf-arrow-end',
        `${shelfRect.right - (window.innerWidth - queueInset - ARROW_EDGE)}px`,
      );
    }
    const previous = element.scrollLeft > 2;
    const next = element.scrollLeft + element.clientWidth < element.scrollWidth - 2;
    if (alignToCover) {
      const cover = element.querySelector<HTMLElement>('[data-shelf-cover]');
      if (cover)
        element.parentElement?.style.setProperty(
          '--shelf-arrow-top',
          `${cover.getBoundingClientRect().top - element.getBoundingClientRect().top + cover.offsetHeight / 2}px`,
        );
    }
    setEdges((current) =>
      current.previous === previous && current.next === next ? current : { previous, next },
    );
  }, [alignToCover]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    // The page narrows when the queue opens while the shelf itself keeps its width.
    if (element.parentElement?.parentElement) observer.observe(element.parentElement.parentElement);
    const content = element.closest('[data-scroll-viewport]')?.firstElementChild;
    if (content) observer.observe(content);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [children, update]);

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
    element.scrollBy({
      left: direction * columns * stride,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
  };

  return (
    <section aria-label={label} className={`horizontal-shelf ${className}`}>
      <div
        ref={viewport}
        role="presentation"
        className="horizontal-shelf-viewport"
        onScroll={update}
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
      <button
        type="button"
        aria-label={`${label}：向左浏览`}
        disabled={!edges.previous}
        onClick={() => move(-1)}
        className="horizontal-shelf-arrow horizontal-shelf-previous"
      >
        <svg aria-hidden="true" viewBox="0 0 24 48">
          <path d="M15 5 7 24 15 43" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={`${label}：向右浏览`}
        disabled={!edges.next}
        onClick={() => move(1)}
        className="horizontal-shelf-arrow horizontal-shelf-next"
      >
        <svg aria-hidden="true" viewBox="0 0 24 48">
          <path d="m9 5 8 19-8 19" />
        </svg>
      </button>
    </section>
  );
}
