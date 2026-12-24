import { useTranslation } from 'react-i18next';
import { useLoad } from '@/hooks/useLoad';
import { useState } from 'react';
import { toast } from 'react-hot-toast';

import {
  SettingsGroup,
  SettingsPopup,
  SettingsRow,
} from '@/features/settings/components/SettingsControls';
import { audioService, type AudioOutputInfo } from '@/services/audioService';
import { useAudioOutputStore } from '@/store/useAudioOutputStore';
import { errorMessage } from '@/utils/errorMessage';

async function fetchAudioOutputs() {
  return audioService.listAudioOutputs();
}

export default function AudioOutputSection() {
  const { t } = useTranslation();
  const preferredDevice = useAudioOutputStore((s) => s.preferredDevice);
  const activeDevice = useAudioOutputStore((s) => s.activeDevice);
  const setPreferredDevice = useAudioOutputStore((s) => s.setPreferredDevice);
  const [audioOutputs, setAudioOutputs] = useState<AudioOutputInfo[]>([]);

  const preferredDeviceAvailable = preferredDevice
    ? audioOutputs.some((device) => device.id === preferredDevice)
    : true;
  const selectedAudioOutput = preferredDeviceAvailable ? (preferredDevice ?? '') : '';
  const activeDeviceName = audioOutputs.find((device) => device.id === activeDevice)?.name;
  const selectedAudioOutputLabel = selectedAudioOutput
    ? (audioOutputs.find((device) => device.id === selectedAudioOutput)?.name ??
      selectedAudioOutput)
    : activeDeviceName
      ? t('settings.general.systemOutputDevice', { device: activeDeviceName })
      : t('settings.general.systemOutput');

  const reloadAudioOutputs = async () => {
    try {
      const list = await fetchAudioOutputs();
      setAudioOutputs(list);
    } catch (e) {
      console.error('Failed to load audio outputs', e);
    }
  };

  useLoad(`device:${activeDevice}`, fetchAudioOutputs, setAudioOutputs);

  const handleAudioOutputChange = async (value: string) => {
    try {
      await setPreferredDevice(value === '' ? null : value);
      await reloadAudioOutputs();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'switchAudioOutput'));
    }
  };

  if (audioOutputs.length === 0) {
    return null;
  }

  return (
    <SettingsGroup title={t('settings.general.audioOutput')}>
      <SettingsRow label={t('settings.general.outputDevice')}>
        <SettingsPopup
          label={t('settings.general.outputDevice')}
          value={selectedAudioOutput}
          onChange={(deviceId) => {
            void handleAudioOutputChange(deviceId).catch(console.error);
          }}
          buttonLabel={selectedAudioOutputLabel}
          options={[
            {
              value: '',
              label: t('settings.general.systemOutput'),
              description: activeDeviceName
                ? t('settings.general.currentDevice', { device: activeDeviceName })
                : undefined,
            },
            ...audioOutputs.map((d) => ({
              value: d.id,
              label: d.name,
              description: d.is_system_default
                ? t('settings.general.systemDefaultDevice')
                : undefined,
            })),
          ]}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}
