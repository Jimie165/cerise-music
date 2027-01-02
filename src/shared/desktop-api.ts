import type { FileDialogOptions, LocalEvent, LocalMethod } from '@shared/local-api.js';
import type { OnlineApi } from '@shared/online-api.js';
import type { CoverThumbnailSize } from '@shared/online-artwork.js';

export const REPOSITORY_URL = 'https://github.com/Jimie165/cerise-music';

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UpdateCheckResult {
  latestVersion: string;
  updateAvailable: boolean;
}

export interface DesktopApi {
  readonly online: OnlineApi;
  readonly local: {
    invoke: (method: LocalMethod, args: Record<string, unknown>) => Promise<unknown>;
    openDialog: (options: FileDialogOptions) => Promise<string | string[] | null>;
    directories: () => Promise<{ data: string; cache: string }>;
    resourceUrl: (path: string, thumbnail?: CoverThumbnailSize) => Promise<string>;
    onEvent: (callback: (event: LocalEvent) => void) => () => void;
  };
  readonly windowControls: {
    setBackgroundPlaybackSync: (enabled: boolean) => Promise<void>;
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizedChange: (callback: (maximized: boolean) => void) => () => void;
    isFullscreen: () => Promise<boolean>;
    setFullscreen: (fullscreen: boolean) => Promise<void>;
    onFullscreenChange: (callback: (fullscreen: boolean) => void) => () => void;
  };
  readonly update: {
    check: () => Promise<UpdateCheckResult>;
    download: () => Promise<void>;
    /** Quits, installs the downloaded update and starts it. */
    install: () => Promise<void>;
    onProgress: (callback: (percent: number) => void) => () => void;
  };
  /** Average luminance (0–1) of window regions in CSS pixels; null when nothing was captured. */
  sampleLuminance: (rects: Rectangle[]) => Promise<number | null>;
  readonly versions: {
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  };
}
