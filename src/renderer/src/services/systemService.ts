import { isMac } from '@/utils/platform';

export const systemService = {
  minimize: (): Promise<void> => window.cerise.windowControls.minimize(),
  toggleMaximize: (): Promise<void> => window.cerise.windowControls.toggleMaximize(),
  close: (): Promise<void> => window.cerise.windowControls.close(),
  onResize: (callback: () => void): Promise<() => void> => {
    window.addEventListener('resize', callback);
    return Promise.resolve(() => window.removeEventListener('resize', callback));
  },
  isMaximized: (): Promise<boolean> => window.cerise.windowControls.isMaximized(),
  onMaximizedChange: (callback: (maximized: boolean) => void): (() => void) =>
    window.cerise.windowControls.onMaximizedChange(callback),
  // macOS has one fullscreen state, which its green window button changes as well.
  isFullscreen: (): Promise<boolean> =>
    isMac
      ? window.cerise.windowControls.isFullscreen()
      : Promise.resolve(Boolean(document.fullscreenElement)),
  onFullscreenChange: (callback: (fullscreen: boolean) => void): (() => void) => {
    if (isMac) return window.cerise.windowControls.onFullscreenChange(callback);
    const listener = () => callback(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', listener);
    return () => document.removeEventListener('fullscreenchange', listener);
  },
  setWindowButtonsVisible: (visible: boolean): Promise<void> =>
    window.cerise.windowControls.setButtonsVisible(visible),
  isPointerOverWindowButtons: (): Promise<boolean> =>
    window.cerise.windowControls.isPointerOverButtons(),
  setFullscreen: async (fullscreen: boolean): Promise<void> => {
    if (isMac) {
      await window.cerise.windowControls.setFullscreen(fullscreen);
    } else if (fullscreen) {
      await document.documentElement.requestFullscreen().catch(() => undefined);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
  },
};
