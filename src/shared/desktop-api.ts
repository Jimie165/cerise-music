import type { CoreProbe, CoreResult } from '@shared/playback.js';

export interface DesktopApi {
  readonly windowControls: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizedChange: (callback: (maximized: boolean) => void) => () => void;
  };
  probeCore: () => Promise<CoreResult<CoreProbe>>;
  readonly versions: {
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  };
}
