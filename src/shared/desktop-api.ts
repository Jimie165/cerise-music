import type { FileDialogOptions, LocalEvent, LocalMethod } from '@shared/local-api.js';
import type { CoreProbe, CoreResult } from '@shared/playback.js';

export interface DesktopApi {
  readonly local: {
    invoke: (method: LocalMethod, args: Record<string, unknown>) => Promise<unknown>;
    openDialog: (options: FileDialogOptions) => Promise<string | string[] | null>;
    directories: () => Promise<{ data: string; cache: string }>;
    resourceUrl: (path: string) => Promise<string>;
    onEvent: (callback: (event: LocalEvent) => void) => () => void;
  };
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
