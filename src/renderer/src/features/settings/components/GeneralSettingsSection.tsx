import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { AnimatePresence, motion } from 'framer-motion';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSlider,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useThemeStore } from '@/store/useThemeStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import RefreshButton from '@/components/common/RefreshButton';

export default function GeneralSettingsSection() {
  const crossfadeEnabled = usePlayerStore((s) => s.crossfadeEnabled);
  const crossfadeSeconds = usePlayerStore((s) => s.crossfadeSeconds);
  const setCrossfadeEnabled = usePlayerStore((s) => s.setCrossfadeEnabled);
  const setCrossfadeSeconds = usePlayerStore((s) => s.setCrossfadeSeconds);
  const smartMixAnimation = usePlayerStore((s) => s.smartMixAnimation);
  const setSmartMixAnimation = usePlayerStore((s) => s.setSmartMixAnimation);
  const skipUnavailableAudio = usePlayerStore((s) => s.skipUnavailableAudio);
  const setSkipUnavailableAudio = usePlayerStore((s) => s.setSkipUnavailableAudio);
  const keepScrollPosition = useThemeStore((s) => s.keepScrollPosition);
  const setKeepScrollPosition = useThemeStore((s) => s.setKeepScrollPosition);
  const triggerLibraryUpdate = useLibraryStore((s) => s.triggerLibraryUpdate);
  const refreshFavorites = useLibraryStore((s) => s.refreshFavorites);
  const refreshRecentHistory = useLibraryStore((s) => s.refreshRecentHistory);
  const [isRefreshingMusic, setIsRefreshingMusic] = useState(false);
  const handleRefreshMusicLibrary = async () => {
    if (isRefreshingMusic) return;
    setIsRefreshingMusic(true);
    try {
      await libraryService.refreshLibrary();
      triggerLibraryUpdate();
      await refreshFavorites();
      await refreshRecentHistory();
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
    <>
      <SettingsGroup title="播放">
        <SettingsRow label="交叉渐入渐出">
          <SettingsSwitch
            label="交叉渐入渐出"
            checked={crossfadeEnabled}
            onChange={setCrossfadeEnabled}
          />
        </SettingsRow>
        <AnimatePresence initial={false}>
          {crossfadeEnabled && (
            <motion.div
              key="crossfade-duration"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              className="overflow-hidden"
            >
              <SettingsRow label="过渡时长">
                <SettingsSlider
                  label="交叉渐入渐出时长（秒）"
                  min={1}
                  max={12}
                  value={crossfadeSeconds}
                  onChange={setCrossfadeSeconds}
                />
                <output className="w-10 text-right text-sm tabular-nums text-on-surface-variant">
                  {crossfadeSeconds} 秒
                </output>
              </SettingsRow>
              <SettingsRow label="智能混音动画（实验）">
                <SettingsSwitch
                  label="智能混音动画（实验）"
                  checked={smartMixAnimation}
                  onChange={setSmartMixAnimation}
                />
              </SettingsRow>
            </motion.div>
          )}
        </AnimatePresence>
        <SettingsRow
          label="获取音频失败时自动跳过"
          description="确认音频无法获取时播放下一首，缓冲时不会跳过"
        >
          <SettingsSwitch
            label="获取音频失败时自动跳过"
            checked={skipUnavailableAudio}
            onChange={setSkipUnavailableAudio}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="浏览">
        <SettingsRow label="保留滚动位置" description="通过侧栏切换页面时，回到上次浏览的位置">
          <SettingsSwitch
            label="保留滚动位置"
            checked={keepScrollPosition}
            onChange={setKeepScrollPosition}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="资料库">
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
    </>
  );
}
