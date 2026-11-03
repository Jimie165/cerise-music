import { useEffect, useState } from 'react';
import {
  VscChromeMinimize,
  VscChromeMaximize,
  VscChromeRestore,
  VscChromeClose,
} from 'react-icons/vsc';
import { systemService } from '@/services/systemService';

export default function TitleBar() {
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
  return (
    <div
      data-tauri-drag-region="false"
      className="window-controls fixed top-0 right-0 z-100 flex h-10 items-center gap-1 pr-3"
    >
      <button
        type="button"
        aria-label="最小化"
        title="最小化"
        className={`${buttonClass} hover:bg-on-surface/10`}
        onClick={() => {
          void systemService.minimize().catch(console.error);
        }}
      >
        <VscChromeMinimize className="text-lg" />
      </button>
      <button
        type="button"
        aria-label={isMaximized ? '还原' : '最大化'}
        title={isMaximized ? '还原' : '最大化'}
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
        aria-label="关闭窗口"
        title="关闭窗口"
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
