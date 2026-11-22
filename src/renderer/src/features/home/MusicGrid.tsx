import { useMemo, type ReactNode } from 'react';
import PageContainer from '@/components/layout/PageContainer';
import { isOnlineRecentItem } from '@/features/online-music/onlineMusicService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import OpenFileMenu from '@/features/home/components/OpenFileMenu';
import HomeRecommendations from '@/features/home/components/HomeRecommendations';
import EmptyState from '@/features/home/components/EmptyState';
import RecentGrid from '@/features/home/components/RecentGrid';
import RecentShelf from '@/features/home/components/RecentShelf';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useRecentPlayback } from '@/features/home/hooks/useRecentPlayback';

type RecentPlayback = ReturnType<typeof useRecentPlayback>;

// Every played song updates the history. Only the recent sections subscribe to it, so a track change
// doesn't re-render the rest of the home page, such as the recommendation shelves.
function useVisibleRecentHistory() {
  const history = useLibraryStore((state) => state.recentHistory);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  // With online music off, its songs and playlists leave the home page along with the rest of it.
  return useMemo(
    () => (onlineEnabled ? history : history.filter((item) => !isOnlineRecentItem(item))),
    [history, onlineEnabled],
  );
}

function HomeRecentShelf({ playback, empty }: { playback: RecentPlayback; empty: ReactNode }) {
  const recentHistory = useVisibleRecentHistory();
  return <RecentShelf items={recentHistory} playback={playback} empty={empty} />;
}

function HomeRecentGrid({
  playback,
  empty,
  active,
}: {
  playback: RecentPlayback;
  empty: ReactNode;
  active: boolean;
}) {
  const recentHistory = useVisibleRecentHistory();
  return (
    <section>
      {/* The grid below pads its first row by 12px. */}
      <div className="mb-[calc(var(--section-heading-gap)-12px)] flex items-center justify-between">
        <h2 className="text-[17px] font-bold leading-5.5 tracking-[-0.015em] text-on-surface">
          最近播放
        </h2>
      </div>
      {recentHistory.length === 0 ? (
        empty
      ) : (
        <RecentGrid items={recentHistory} playback={playback} active={active} />
      )}
    </section>
  );
}

export default function MusicGrid() {
  const homeActive = useNavigationStore(
    (state) => state.currentPage === 'home' && state.overlayStack.length === 0,
  );
  const playback = useRecentPlayback();
  const { handleOpenFolder, handleOpenFile } = playback;
  const openFile = () => {
    void handleOpenFile().catch(console.error);
  };
  const empty = <EmptyState onOpenFile={openFile} />;

  return (
    <PageContainer
      title="主页"
      headerDivider={false}
      actions={
        <OpenFileMenu
          onOpenFile={openFile}
          onOpenFolder={() => {
            void handleOpenFolder().catch(console.error);
          }}
        />
      }
    >
      <HomeRecommendations
        recentShelf={<HomeRecentShelf playback={playback} empty={empty} />}
        recentGrid={<HomeRecentGrid playback={playback} empty={empty} active={homeActive} />}
      />
    </PageContainer>
  );
}
