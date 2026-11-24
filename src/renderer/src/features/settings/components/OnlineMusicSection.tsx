import { useState } from 'react';
import clsx from 'clsx';
import { toast } from 'react-hot-toast';
import {
  SettingsGroup,
  SettingsPopup,
  SettingsRow,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { switchCurrentOnlineQuality } from '@/features/online-music/switchCurrentOnlineQuality';
import type { OnlineQuality } from '@/features/online-music/types';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useThemeStore } from '@/store/useThemeStore';

const qualityOptions: { value: OnlineQuality; label: string }[] = [
  { value: 'hires', label: '高解析度无损' },
  { value: 'lossless', label: '无损' },
  { value: 'high', label: '高质量' },
  { value: 'standard', label: '标准音质' },
];

export default function OnlineMusicSection() {
  const enabled = useOnlineMusicSettings((state) => state.enabled);
  const autoSwitchSource = useOnlineMusicSettings((state) => state.autoSwitchSource);
  const setAutoSwitchSource = useOnlineMusicSettings((state) => state.setAutoSwitchSource);
  const preferDolbyAtmos = useOnlineMusicSettings((state) => state.preferDolbyAtmos);
  const videoCovers = useOnlineMusicSettings((state) => state.videoCovers);
  const setVideoCovers = useOnlineMusicSettings((state) => state.setVideoCovers);
  const setPreferDolbyAtmos = useOnlineMusicSettings((state) => state.setPreferDolbyAtmos);
  const setEnabled = useOnlineMusicSettings((state) => state.setEnabled);
  const quality = useOnlineMusicSettings((state) => state.quality);
  const setQuality = useOnlineMusicSettings((state) => state.setQuality);
  const playlistSourceColumn = useThemeStore((state) => state.playlistSourceColumn);
  const setPlaylistSourceColumn = useThemeStore((state) => state.setPlaylistSourceColumn);
  const [changing, setChanging] = useState(false);

  const changeEnabled = (value: boolean) => {
    setEnabled(value);
    // Online songs appear in or drop out of library, playlist and favorite views.
    const library = useLibraryStore.getState();
    library.triggerLibraryUpdate();
    library.triggerPlaylistUpdate();
    void library.refreshFavorites().catch(console.error);
  };

  const changeQuality = async (value: OnlineQuality) => {
    if (changing || value === quality) return;
    setChanging(true);
    try {
      // The playing song follows the new default unless it has its own quality override.
      const track = usePlayerStore.getState().metadata?.online;
      if (
        track &&
        !useOnlineMusicSettings.getState().trackQualities[`online://${track.provider}/${track.id}`]
      ) {
        await switchCurrentOnlineQuality(track, value);
      }
      setQuality(value);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setChanging(false);
    }
  };

  const changeDolbyAtmos = async (value: boolean) => {
    setPreferDolbyAtmos(value);
    const { metadata } = usePlayerStore.getState();
    if (!metadata?.online || !metadata.path) return;
    try {
      await switchCurrentOnlineQuality(
        metadata.online,
        useOnlineMusicSettings.getState().qualityFor(metadata.path),
        value,
      );
    } catch (error) {
      if (useOnlineMusicSettings.getState().preferDolbyAtmos === value)
        toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <SettingsGroup title="在线音乐">
      <SettingsRow
        label="显示在线音乐"
        description="在音乐库下方显示入口，连接音乐账号、浏览歌单和播放在线歌曲"
      >
        <SettingsSwitch checked={enabled} onChange={changeEnabled} label="显示在线音乐" />
      </SettingsRow>
      <div
        inert={!enabled}
        className={clsx(
          'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-250 motion-safe:ease-[cubic-bezier(0.2,0,0,1)]',
          enabled ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="settings-row-dividers min-h-0 overflow-hidden [&>*]:relative">
          <SettingsRow
            label="自动切换音源"
            description="开始播放失败时，尝试其他已登录平台的同版本歌曲"
          >
            <SettingsSwitch
              label="自动切换音源"
              checked={autoSwitchSource}
              onChange={setAutoSwitchSource}
            />
          </SettingsRow>
          <SettingsRow label="默认音质" description="单曲可在歌曲信息中单独设置音质">
            <SettingsPopup
              label="默认音质"
              value={quality}
              onChange={(value) => void changeQuality(value)}
              options={qualityOptions}
            />
          </SettingsRow>
          <SettingsRow
            label="杜比全景声"
            description="以杜比全景声和其他杜比音效格式播放支持的歌曲"
          >
            <SettingsSwitch
              label="杜比全景声"
              checked={preferDolbyAtmos}
              onChange={(value) => void changeDolbyAtmos(value)}
            />
          </SettingsRow>
          <SettingsRow
            label="在线歌曲视频封面"
            description="播放页显示 QQ 音乐和网易云音乐提供的视频封面"
          >
            <SettingsSwitch
              label="在线歌曲视频封面"
              checked={videoCovers}
              onChange={setVideoCovers}
            />
          </SettingsRow>
          <SettingsRow label="播放列表显示歌曲来源" description="艺人改为显示在歌曲标题下方">
            <SettingsSwitch
              label="播放列表显示歌曲来源"
              checked={playlistSourceColumn}
              onChange={setPlaylistSourceColumn}
            />
          </SettingsRow>
        </div>
      </div>
    </SettingsGroup>
  );
}
