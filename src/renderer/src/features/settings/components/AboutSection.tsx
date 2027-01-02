import { useTranslation } from 'react-i18next';
import { toast } from 'react-hot-toast';
import { IoLogoGithub, IoOpenOutline } from 'react-icons/io5';
import { REPOSITORY_URL } from '@shared/desktop-api';
import AppLogo from '@/components/common/AppLogo';
import RefreshIcon from '@/components/common/RefreshIcon';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import { useUpdateStore } from '@/store/useUpdateStore';
import { errorMessage } from '@/utils/errorMessage';
import { isMac } from '@/utils/platform';

const buttonClassName =
  'settings-control flex items-center gap-1 rounded-md px-3 py-1 text-[13px] font-medium text-on-surface transition-transform active:scale-[0.97] disabled:cursor-wait disabled:text-on-surface-variant';

export default function AboutSection() {
  const { t } = useTranslation();
  const autoCheckEnabled = useUpdateStore((state) => state.autoCheckEnabled);
  const setAutoCheckEnabled = useUpdateStore((state) => state.setAutoCheckEnabled);
  const status = useUpdateStore((state) => state.status);
  const latestVersion = useUpdateStore((state) => state.latestVersion);
  const downloadPercent = useUpdateStore((state) => state.downloadPercent);
  const checkForUpdates = useUpdateStore((state) => state.checkForUpdates);
  const downloadUpdate = useUpdateStore((state) => state.downloadUpdate);
  const statusText = {
    idle: undefined,
    checking: t('settings.about.checking'),
    'up-to-date': t('settings.about.upToDate'),
    available: t('app.updateAvailable', { version: latestVersion }),
    'check-failed': t('settings.about.checkFailed'),
    downloading: t('settings.about.downloading', { percent: Math.floor(downloadPercent) }),
    'download-failed': t('settings.about.downloadFailed'),
    downloaded: t('settings.about.downloaded', { version: latestVersion }),
  }[status];

  return (
    <>
      <div className="flex flex-col items-center pb-2 pt-2 text-center">
        <AppLogo alt="" className="h-24 w-24 object-contain drop-shadow-md" />
        <h3 className="mt-4 text-xl font-semibold text-on-surface">Cerise Music</h3>
        <p className="mt-1 text-[13px] text-on-surface-variant">
          {t('settings.about.version', { version: import.meta.env.APP_VERSION })}
        </p>
      </div>
      {!isMac && (
        <SettingsGroup>
          <SettingsRow label={t('settings.about.autoCheck')}>
            <SettingsSwitch
              label={t('settings.about.autoCheck')}
              checked={autoCheckEnabled}
              onChange={setAutoCheckEnabled}
            />
          </SettingsRow>
          <SettingsRow label={t('settings.about.softwareUpdate')} description={statusText}>
            {status === 'downloaded' ? (
              <button
                type="button"
                onClick={() => {
                  window.cerise.update
                    .install()
                    .catch((error: unknown) => toast.error(errorMessage(error)));
                }}
                className={buttonClassName}
              >
                {t('settings.about.install')}
              </button>
            ) : status === 'available' ||
              status === 'downloading' ||
              status === 'download-failed' ? (
              <button
                type="button"
                disabled={status === 'downloading'}
                onClick={() => {
                  // The row shows a failure, here and below.
                  downloadUpdate().catch(console.error);
                }}
                className={buttonClassName}
              >
                {t('settings.about.download')}
              </button>
            ) : (
              <button
                type="button"
                disabled={status === 'checking'}
                onClick={() => {
                  checkForUpdates().catch(console.error);
                }}
                className={buttonClassName}
              >
                <RefreshIcon spinning={status === 'checking'} className="text-base" />
                {t('settings.about.check')}
              </button>
            )}
          </SettingsRow>
        </SettingsGroup>
      )}
      <SettingsGroup>
        <a
          href={REPOSITORY_URL}
          target="_blank"
          rel="noreferrer"
          draggable={false}
          className="flex min-h-11 items-center gap-3 px-3.5 py-2.5 text-sm text-on-surface transition-colors hover:bg-on-surface/4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        >
          <IoLogoGithub aria-hidden="true" className="text-lg" />
          <span className="flex-1">{t('settings.about.repository')}</span>
          <IoOpenOutline aria-hidden="true" className="text-base text-on-surface-variant" />
        </a>
      </SettingsGroup>
    </>
  );
}
