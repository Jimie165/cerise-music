import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { SettingsGroup, SettingsRow } from '@/features/settings/components/SettingsControls';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import RefreshIcon from '@/components/common/RefreshIcon';
import { errorMessage } from '@/utils/errorMessage';

export default function LibraryRefreshSection() {
  const { t } = useTranslation();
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
      toast.success(t('settings.library.refreshed'), { id: 'refresh-music-library' });
    } catch (error) {
      console.error('Failed to refresh music library', error);
      toast.error(errorMessage(error, 'refreshLibrary'), { id: 'refresh-music-library' });
    } finally {
      setTimeout(() => setIsRefreshingMusic(false), 800);
    }
  };

  return (
    <SettingsGroup>
      <SettingsRow
        label={t('settings.library.refresh')}
        description={t('settings.library.refreshInfo')}
      >
        <button
          type="button"
          aria-label={t('settings.library.refresh')}
          disabled={isRefreshingMusic}
          onClick={() => {
            void handleRefreshMusicLibrary().catch(console.error);
          }}
          className="settings-control flex items-center gap-1 rounded-md px-3 py-1 text-[13px] font-medium text-on-surface transition-transform active:scale-[0.97] disabled:cursor-wait disabled:text-on-surface-variant"
        >
          <RefreshIcon spinning={isRefreshingMusic} className="text-base" />
          {isRefreshingMusic
            ? t('settings.library.refreshing')
            : t('settings.library.refreshAction')}
        </button>
      </SettingsRow>
    </SettingsGroup>
  );
}
