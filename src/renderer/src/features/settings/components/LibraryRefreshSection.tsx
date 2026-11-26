import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { SettingsGroup, SettingsRow } from '@/features/settings/components/SettingsControls';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import RefreshButton from '@/components/common/RefreshButton';

export default function LibraryRefreshSection() {
  const triggerLibraryUpdate = useLibraryStore((s) => s.triggerLibraryUpdate);
  const refreshFavorites = useLibraryStore((s) => s.refreshFavorites);
  const refreshLibrarySnapshots = useLibraryStore((s) => s.refreshLibrarySnapshots);
  const [isRefreshingMusic, setIsRefreshingMusic] = useState(false);
  const handleRefreshMusicLibrary = async () => {
    if (isRefreshingMusic) return;
    setIsRefreshingMusic(true);
    try {
      await libraryService.refreshLibrary();
      triggerLibraryUpdate();
      await refreshFavorites();
      await refreshLibrarySnapshots();
      toast.success('资料库已刷新', { id: 'refresh-music-library' });
    } catch (error) {
      console.error('Failed to refresh music library', error);
      const message =
        typeof error === 'string'
          ? error
          : error instanceof Error
            ? error.message
            : '刷新资料库失败';
      toast.error(message || '刷新资料库失败', { id: 'refresh-music-library' });
    } finally {
      setTimeout(() => setIsRefreshingMusic(false), 800);
    }
  };

  return (
    <SettingsGroup>
      <SettingsRow label="刷新资料库" description="重新扫描文件夹并更新元数据">
        <RefreshButton
          label="刷新资料库"
          refreshing={isRefreshingMusic}
          onClick={() => {
            void handleRefreshMusicLibrary().catch(console.error);
          }}
          className="settings-control rounded-md font-medium"
        >
          {isRefreshingMusic ? '刷新中…' : '刷新'}
        </RefreshButton>
      </SettingsRow>
    </SettingsGroup>
  );
}
