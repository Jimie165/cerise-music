import { useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';

import i18n from '@/i18n/index';
import { useUpdateStore } from '@/store/useUpdateStore';
import { isMac } from '@/utils/platform';

export function useAutoUpdateCheck() {
  const autoCheckEnabled = useUpdateStore((state) => state.autoCheckEnabled);
  const checkForUpdates = useUpdateStore((state) => state.checkForUpdates);
  const hasChecked = useRef(false);

  useEffect(() => {
    // macOS only installs updates of signed apps.
    if (isMac || !autoCheckEnabled || hasChecked.current) return;
    hasChecked.current = true;
    // Turned on after a manual check, whose result (or download) stays.
    if (useUpdateStore.getState().status !== 'idle') return;

    void checkForUpdates()
      .then((result) => {
        if (result.updateAvailable) {
          toast(i18n.t('app.updateAvailable', { version: result.latestVersion }), {
            id: 'auto-update-check',
          });
        }
      })
      .catch(() => {
        // 启动时静默处理网络或尚未发布 Release 的情况，手动检查会显示具体错误。
      });
  }, [autoCheckEnabled, checkForUpdates]);
}
