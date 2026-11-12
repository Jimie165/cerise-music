import { useRef } from 'react';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';
import RecentCard, { RecentContextMenu } from '@/features/home/components/RecentCard';
import { useRecentSelection } from '@/features/home/hooks/useRecentSelection';
import type { useRecentPlayback } from '@/features/home/hooks/useRecentPlayback';
import type { RecentItem } from '@/types';

/** Every recently played item in a cover grid. */
export default function RecentGrid({
  items,
  playback,
  active,
}: {
  items: RecentItem[];
  playback: ReturnType<typeof useRecentPlayback>;
  active: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const contentWidth = useMainContentWidth(
    getSparseGridBreakpoints(items.length, 'large'),
    hostRef,
  );
  useRecentSelection(items, active);
  return (
    <div ref={hostRef} className="content-grid-large-host">
      <VirtualizedGrid
        data={items}
        itemKey={(_index, item) => item.id}
        listClassName="grid content-grid-large pt-3"
        listStyle={getSparseGridStyle(contentWidth, items.length, 24, 'large')}
        itemContent={(index, item) => (
          <RecentCard item={item} index={index} playback={playback} selectable />
        )}
      />
      <RecentContextMenu playback={playback} selectable />
    </div>
  );
}
