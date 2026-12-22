import { useState } from 'react';
import type { ReactNode } from 'react';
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
  const { className, coverRatio, rest: initialRest } = layouts[layout];
  // The exact rest is known once the shelf has been shown.
  const [rest, setRest] = useState(initialRest);
  const [ref, near] = useNearViewport<HTMLDivElement>((element) => {
    const cover = element.querySelector('[data-shelf-cover]');
    setRest(element.getBoundingClientRect().height - (cover?.getBoundingClientRect().height ?? 0));
  });
  return (
    <div ref={ref}>
      {near ? (
        children
      ) : (
        <div
          className={className}
          style={{
            height: coverRatio ? `calc(var(--shelf-item-width) * ${coverRatio} + ${rest}px)` : rest,
          }}
        />
      )}
    </div>
  );
}
