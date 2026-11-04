import type { FileDialogOptions, LocalEvent, LocalMethod } from '@shared/local-api.js';
import type { CoreProbe, CoreResult } from '@shared/playback.js';
import type { OnlineApi } from '@shared/online-api.js';

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DesktopApi {
  readonly online: OnlineApi;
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
  /** Average luminance (0–1) of window regions in CSS pixels; null when nothing was captured. */
  sampleLuminance: (rects: Rectangle[]) => Promise<number | null>;
  probeCore: () => Promise<CoreResult<CoreProbe>>;
  readonly versions: {
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  };
}
