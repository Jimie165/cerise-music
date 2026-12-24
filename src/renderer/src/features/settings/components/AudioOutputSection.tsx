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
    : `跟随系统默认${activeDeviceName ? `（当前：${activeDeviceName}）` : ''}`;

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
    <SettingsGroup title="音频输出">
      <SettingsRow label="输出设备">
        <SettingsPopup
          label="输出设备"
          value={selectedAudioOutput}
          onChange={(deviceId) => {
            void handleAudioOutputChange(deviceId).catch(console.error);
          }}
          buttonLabel={selectedAudioOutputLabel}
          options={[
            {
              value: '',
              label: '跟随系统默认',
              description: activeDeviceName ? `当前：${activeDeviceName}` : undefined,
            },
            ...audioOutputs.map((d) => ({
              value: d.id,
              label: d.name,
              description: d.is_system_default ? '系统默认设备' : undefined,
            })),
          ]}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}
