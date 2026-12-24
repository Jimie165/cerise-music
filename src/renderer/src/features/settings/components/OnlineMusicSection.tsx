import { useTranslation } from 'react-i18next';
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
import { errorMessage } from '@/utils/errorMessage';

export default function OnlineMusicSection() {
  const { t } = useTranslation();
  const enabled = useOnlineMusicSettings((state) => state.enabled);
  const autoSwitchSource = useOnlineMusicSettings((state) => state.autoSwitchSource);
  const setAutoSwitchSource = useOnlineMusicSettings((state) => state.setAutoSwitchSource);
  const preferDolbyAtmos = useOnlineMusicSettings((state) => state.preferDolbyAtmos);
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
      toast.error(errorMessage(error));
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
        toast.error(errorMessage(error));
    }
  };

  return (
    <SettingsGroup title={t('settings.online.music')}>
      <SettingsRow label={t('settings.online.show')} description={t('settings.online.showInfo')}>
        <SettingsSwitch
          checked={enabled}
          onChange={changeEnabled}
          label={t('settings.online.show')}
        />
      </SettingsRow>
      <div
        inert={!enabled}
        className={clsx(
          'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-250 motion-safe:ease-[cubic-bezier(0.2,0,0,1)]',
          enabled ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="settings-row-dividers min-h-0 overflow-hidden *:relative">
          <SettingsRow
            label={t('settings.online.switchSource')}
            description={t('settings.online.switchSourceInfo')}
          >
            <SettingsSwitch
              label={t('settings.online.switchSource')}
              checked={autoSwitchSource}
              onChange={setAutoSwitchSource}
            />
          </SettingsRow>
          <SettingsRow
            label={t('settings.online.quality')}
            description={t('settings.online.qualityInfo')}
          >
            <SettingsPopup
              label={t('settings.online.quality')}
              value={quality}
              onChange={(value) => void changeQuality(value)}
              options={[
                { value: 'hires', label: t('settings.online.hiResLossless') },
                { value: 'lossless', label: t('settings.online.lossless') },
                { value: 'high', label: t('settings.online.highQuality') },
                { value: 'standard', label: t('settings.online.highEfficiency') },
              ]}
            />
          </SettingsRow>
          <SettingsRow
            label={t('settings.online.dolbyAtmos')}
            description={t('settings.online.dolbyAtmosInfo')}
          >
            <SettingsSwitch
              label={t('settings.online.dolbyAtmos')}
              checked={preferDolbyAtmos}
              onChange={(value) => void changeDolbyAtmos(value)}
            />
          </SettingsRow>
          <SettingsRow
            label={t('settings.online.songSource')}
            description={t('settings.online.songSourceInfo')}
          >
            <SettingsSwitch
              label={t('settings.online.songSource')}
              checked={playlistSourceColumn}
              onChange={setPlaylistSourceColumn}
            />
          </SettingsRow>
        </div>
      </div>
    </SettingsGroup>
  );
}
