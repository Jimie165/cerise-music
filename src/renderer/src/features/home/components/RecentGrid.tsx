import { useRef } from 'react';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';
import RecentCard, { RecentContextMenu } from '@/features/home/components/RecentCard';
import { useItemSelection } from '@/hooks/useItemSelection';
import { useRecentAlbumCounts } from '@/features/home/hooks/useRecentAlbumCounts';
import type { useRecentPlayback } from '@/features/home/hooks/useRecentPlayback';
import type { RecentItem } from '@/types';

const getRecentId = (item: RecentItem) => item.id;

/** Every recently played item in a cover grid. */
export default function RecentGrid({
  items,
  playback,
}: {
  items: RecentItem[];
  playback: ReturnType<typeof useRecentPlayback>;
}) {
  useRecentAlbumCounts(items);
  const hostRef = useRef<HTMLDivElement>(null);
  const contentWidth = useMainContentWidth(
    getSparseGridBreakpoints(items.length, 'large'),
    hostRef,
  );
  const { getCardHandlers } = useItemSelection(items, getRecentId, hostRef);
  return (
    <div ref={hostRef} className="content-grid-large-host">
      <VirtualizedGrid
        data={items}
        itemKey={(_index, item) => item.id}
        listClassName="grid content-grid-large pt-3"
        listStyle={getSparseGridStyle(contentWidth, items.length, 24, 'large')}
        itemContent={(index, item) => (
          <RecentCard
            item={item}
            index={index}
            playback={playback}
            getCardHandlers={getCardHandlers}
          />
        )}
      />
      <RecentContextMenu playback={playback} />
    </div>
  );
}
