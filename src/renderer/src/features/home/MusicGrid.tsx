import { useMemo } from 'react';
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

export default function MusicGrid() {
  const history = useLibraryStore((state) => state.recentHistory);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  // With online music off, its songs and playlists leave the home page along with the rest of it.
  const recentHistory = useMemo(
    () => (onlineEnabled ? history : history.filter((item) => !isOnlineRecentItem(item))),
    [history, onlineEnabled],
  );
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
        recentShelf={<RecentShelf items={recentHistory} playback={playback} empty={empty} />}
        recentGrid={
          <section>
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-[17px] font-bold leading-[22px] tracking-[-0.015em] text-on-surface">
                最近播放
              </h2>
            </div>
            {recentHistory.length === 0 ? (
              empty
            ) : (
              <RecentGrid items={recentHistory} playback={playback} active={homeActive} />
            )}
          </section>
        }
      />
    </PageContainer>
  );
}
