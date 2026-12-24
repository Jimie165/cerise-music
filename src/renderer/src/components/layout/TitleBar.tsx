import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { usePageAppearance } from '@/hooks/usePageAppearance';
import {
  VscChromeMinimize,
  VscChromeMaximize,
  VscChromeRestore,
  VscChromeClose,
} from 'react-icons/vsc';
import { systemService } from '@/services/systemService';

export default function TitleBar() {
  const { t } = useTranslation();
  const appearance = usePageAppearance();
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    let receivedChange = false;
    const unsubscribe = systemService.onMaximizedChange((maximized) => {
      receivedChange = true;
      setIsMaximized(maximized);
    });
    void systemService
      .isMaximized()
      .then((maximized) => {
        if (active && !receivedChange) setIsMaximized(maximized);
      })
      .catch(console.error);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const buttonClass =
    'flex h-8 w-8 items-center justify-center rounded-full text-on-surface transition-colors focus-visible:outline-2 focus-visible:outline-primary';
  const resizeLabel = isMaximized ? t('window.restore') : t('window.maximize');
  return (
    <div
      data-glass-tone={appearance}
      data-tauri-drag-region="false"
      className="window-controls fixed top-2 right-3 z-100 isolate flex h-9 items-center gap-1 rounded-full px-1"
    >
      <button
        type="button"
        aria-label={t('window.minimize')}
        className={`${buttonClass} hover:bg-on-surface/10`}
        onClick={() => {
          void systemService.minimize().catch(console.error);
        }}
      >
        <VscChromeMinimize className="text-lg" />
      </button>
      <button
        type="button"
        aria-label={resizeLabel}
        className={`${buttonClass} hover:bg-on-surface/10`}
        onClick={() => {
          void systemService.toggleMaximize().catch(console.error);
        }}
      >
        {isMaximized ? (
          <VscChromeRestore className="text-lg" />
        ) : (
          <VscChromeMaximize className="text-lg" />
        )}
      </button>
      <button
        type="button"
        aria-label={t('window.close')}
        className={`${buttonClass} hover:bg-red-500 hover:text-white`}
        onClick={() => {
          void systemService.close().catch(console.error);
        }}
      >
        <VscChromeClose className="text-lg" />
      </button>
    </div>
  );
}
