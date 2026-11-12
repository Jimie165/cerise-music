import HorizontalShelf from '@/components/common/HorizontalShelf';
import SectionChevron from '@/components/common/SectionChevron';
import RecentCard, { RecentContextMenu } from '@/features/home/components/RecentCard';
import type { useRecentPlayback } from '@/features/home/hooks/useRecentPlayback';
import { useNavigationStore } from '@/store/useNavigationStore';
import type { RecentItem } from '@/types';

/** How many recent items the home shelf shows before pointing to the full history page. */
const SHELF_LIMIT = 12;

/** The home page's recent history as one scrolling row, used alongside online recommendations. */
export default function RecentShelf({
  items,
  playback,
  empty,
}: {
  items: RecentItem[];
  playback: ReturnType<typeof useRecentPlayback>;
  empty: React.ReactNode;
}) {
  const shown = items.slice(0, SHELF_LIMIT);
  return (
    <section aria-labelledby="recent-shelf-title">
      <header className="recommendation-heading">
        <h2 id="recent-shelf-title">
          {items.length > SHELF_LIMIT ? (
            <button
              type="button"
              className="recommendation-heading-link"
              onClick={() => useNavigationStore.getState().push({ type: 'recent_history' })}
            >
              <span>最近播放</span>
              <SectionChevron />
            </button>
          ) : (
            '最近播放'
          )}
        </h2>
      </header>
      {shown.length ? (
        <HorizontalShelf label="最近播放" className="recent-shelf" alignToCover>
          {shown.map((item, index) => (
            <RecentCard
              key={item.id}
              item={item}
              index={index}
              playback={playback}
              selectable={false}
            />
          ))}
        </HorizontalShelf>
      ) : (
        empty
      )}
      <RecentContextMenu playback={playback} selectable={false} />
    </section>
  );
}
