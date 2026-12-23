import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import RecentGrid from '@/features/home/components/RecentGrid';
import { useRecentPlayback } from '@/features/home/hooks/useRecentPlayback';
import { useLibraryStore } from '@/store/useLibraryStore';
import '@/features/online-music/OnlineDetailPage.css';

/** Full recent history, opened from the home shelf's heading; laid out like online collections. */
export default function RecentHistoryPage({ active }: { active: boolean }) {
  const recentHistory = useLibraryStore((state) => state.recentHistory);
  const playback = useRecentPlayback();
  return (
    <div className="online-detail">
      <DetailScrollHeader />
      <div className="online-detail-content even-inset">
        <header className="online-collection-heading">
          <h1>最近播放</h1>
        </header>
        <RecentGrid items={recentHistory} playback={playback} active={active} />
      </div>
    </div>
  );
}
