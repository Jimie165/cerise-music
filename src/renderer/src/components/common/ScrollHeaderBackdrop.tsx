import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import { useScrollViewport } from '@/hooks/useScrollViewport';

export default function ScrollHeaderBackdrop({ className }: { className?: string }) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const scrollParent = useScrollViewport(true, backdropRef);

  useEffect(() => {
    const backdrop = backdropRef.current;
    const header = backdrop?.parentElement;
    if (!backdrop || !header || !scrollParent) return;

    const updateBounds = () => {
      const rootRect = scrollParent.getBoundingClientRect();
      if (rootRect.width <= 0) return;
      const headerRect = header.getBoundingClientRect();
      backdrop.style.left = `${rootRect.left + scrollParent.clientLeft - headerRect.left}px`;
      backdrop.style.width = `${scrollParent.clientWidth}px`;
    };
    updateBounds();
    const observer = new ResizeObserver(updateBounds);
    observer.observe(scrollParent);
    observer.observe(header);
    return () => observer.disconnect();
  }, [scrollParent]);

  return (
    <div
      ref={backdropRef}
      aria-hidden="true"
      className={clsx(
        'pointer-events-none absolute inset-y-0 left-0 w-full -z-10 backdrop-blur-xl',
        className,
      )}
    />
  );
}
