import type { CSSProperties, ReactNode } from 'react';
import { useNearViewport } from '@/hooks/useNearViewport';

// A shelf is as tall as its covers, which follow the window width, plus a fixed rest: the text
// under them, or all three rows of a song shelf.
const layouts = {
  featured: { className: 'recommendation-feature-shelf', coverRatio: 4 / 3, rest: 16 },
  cards: { className: 'recommendation-collection-shelf', coverRatio: 1, rest: 66 },
  songs: { className: '', coverRatio: 0, rest: 208 },
};

/** Creates the horizontal shelf inside it first near the viewport, and holds its place until then. */
export default function NearbyShelf({
  layout = 'cards',
  children,
}: {
  layout?: keyof typeof layouts;
  children: ReactNode;
}) {
  const { className, coverRatio, rest } = layouts[layout];
  const [ref, ready] = useNearViewport<HTMLDivElement>();
  const height = coverRatio
    ? `calc(var(--shelf-item-width) * ${coverRatio} + ${rest}px)`
    : `${rest}px`;
  return (
    <div
      ref={ref}
      className={`nearby-shelf ${className}`}
      style={{ '--shelf-height': height, height: ready ? undefined : height } as CSSProperties}
    >
      {ready && children}
    </div>
  );
}
