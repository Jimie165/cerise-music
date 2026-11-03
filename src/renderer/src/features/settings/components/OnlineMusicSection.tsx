import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';

export default function OnlineMusicSection() {
  const enabled = useOnlineMusicSettings((state) => state.enabled);
  const setEnabled = useOnlineMusicSettings((state) => state.setEnabled);
  return (
    <SettingsGroup title="在线音乐">
      <SettingsRow
        label="显示在线音乐"
        description="在音乐库下方显示入口，连接音乐账号、浏览歌单和播放在线歌曲"
      >
        <SettingsSwitch checked={enabled} onChange={setEnabled} label="显示在线音乐" />
      </SettingsRow>
    </SettingsGroup>
  );
}
