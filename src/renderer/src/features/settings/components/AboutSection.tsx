import { useTranslation } from 'react-i18next';
import AppLogo from '@/components/common/AppLogo';
import { APP_VERSION } from '@/services/updateService';

export default function AboutSection() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center pb-2 pt-2 text-center">
      <AppLogo alt="" className="h-24 w-24 object-contain drop-shadow-md" />
      <h3 className="mt-4 text-xl font-semibold text-on-surface">Cerise Music</h3>
      <p className="mt-1 text-[13px] text-on-surface-variant">
        {t('settings.about.version', { version: APP_VERSION })}
      </p>
      <p className="mt-2 text-[13px] text-on-surface-variant">{t('settings.about.description')}</p>
    </div>
  );
}
