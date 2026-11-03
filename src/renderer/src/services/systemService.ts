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
  isFullscreen: (): Promise<boolean> => Promise.resolve(Boolean(document.fullscreenElement)),
  setFullscreen: async (fullscreen: boolean): Promise<void> => {
    if (fullscreen) {
      await document.documentElement.requestFullscreen().catch(() => undefined);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
  },
};
