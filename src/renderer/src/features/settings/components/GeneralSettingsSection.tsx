import { useState } from 'react';
import { IoRefresh } from 'react-icons/io5';
import clsx from 'clsx';
import { toast } from 'react-hot-toast';
import { SettingsGroup, SettingsRow } from '@/features/settings/components/SettingsControls';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { openFileDialog } from '@/services/dialogService';

export default function GeneralSettingsSection() {
  const triggerLibraryUpdate = useLibraryStore((s) => s.triggerLibraryUpdate);
  const refreshFavorites = useLibraryStore((s) => s.refreshFavorites);
  const refreshRecentHistory = useLibraryStore((s) => s.refreshRecentHistory);
  const [isRefreshingMusic, setIsRefreshingMusic] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const handleImport = async () => {
    if (isImporting) return;
    setIsImporting(true);
    try {
      const path = await openFileDialog({
        title: '选择 Simple Player 数据库副本',
        filters: [{ name: 'SQLite 数据库', extensions: ['db', 'sqlite', 'sqlite3'] }],
      });
      if (typeof path !== 'string') return;
      const result = await libraryService.importLegacy(path);
      triggerLibraryUpdate();
      await refreshFavorites();
      await refreshRecentHistory();
      toast.success(`已导入 ${result.songs} 首歌曲、${result.playlists} 个歌单`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导入失败');
    } finally {
      setIsImporting(false);
    }
  };

  const handleRefreshMusicLibrary = async () => {
    if (isRefreshingMusic) return;
    setIsRefreshingMusic(true);
    try {
      await libraryService.refreshLibrary();
      triggerLibraryUpdate();
      await refreshFavorites();
      await refreshRecentHistory();
      toast.success('音乐库已刷新', { id: 'refresh-music-library' });
    } catch (error) {
      console.error('Failed to refresh music library', error);
      const message =
        typeof error === 'string'
          ? error
          : error instanceof Error
            ? error.message
            : '刷新音乐库失败';
      toast.error(message || '刷新音乐库失败', { id: 'refresh-music-library' });
    } finally {
      setTimeout(() => setIsRefreshingMusic(false), 800);
    }
  };

  return (
    <SettingsGroup title="资料库">
      <SettingsRow
        label="导入旧资料库"
        description="仅限空资料库，选择 Simple Player schema 18 数据库副本"
      >
        <button
          onClick={() => {
            void handleImport();
          }}
          disabled={isImporting}
          className="settings-control rounded-md px-3 py-1 text-[13px] font-medium text-on-surface disabled:cursor-wait"
        >
          {isImporting ? '导入中…' : '选择副本'}
        </button>
      </SettingsRow>
      <SettingsRow label="刷新音乐库" description="重新扫描音乐文件夹并更新元数据">
        <button
          onClick={() => {
            void handleRefreshMusicLibrary().catch(console.error);
          }}
          disabled={isRefreshingMusic}
          className="settings-control flex items-center gap-1.5 rounded-md px-3 py-1 text-[13px] font-medium text-on-surface transition-transform active:scale-[0.97] disabled:cursor-wait disabled:text-on-surface-variant"
        >
          <IoRefresh className={clsx('text-base', isRefreshingMusic && 'animate-spin')} />
          {isRefreshingMusic ? '刷新中…' : '刷新'}
        </button>
      </SettingsRow>
    </SettingsGroup>
  );
}
