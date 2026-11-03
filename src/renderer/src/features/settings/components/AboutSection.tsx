import AppLogo from '@/components/common/AppLogo';
import { APP_VERSION } from '@/services/updateService';

export default function AboutSection() {
  return (
    <div className="flex flex-col items-center pb-2 pt-2 text-center">
      <AppLogo alt="" className="h-24 w-24 object-contain drop-shadow-md" />
      <h3 className="mt-4 text-xl font-semibold text-on-surface">Cerise Music</h3>
      <p className="mt-1 text-[13px] text-on-surface-variant">版本 {APP_VERSION}</p>
      <p className="mt-2 text-[13px] text-on-surface-variant">
        注重播放体验、界面设计与性能表现的桌面音乐播放器
      </p>
    </div>
  );
}
