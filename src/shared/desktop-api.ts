import type { FileDialogOptions, LocalEvent, LocalMethod } from '@shared/local-api.js';
import type { OnlineApi } from '@shared/online-api.js';
import type { CoverThumbnailSize } from '@shared/online-artwork.js';

export const REPOSITORY_URL = 'https://github.com/Jimie165/cerise-music';
export const RELEASES_URL = `${REPOSITORY_URL}/releases/latest`;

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

export type AppMenuCommand =
  | 'show-window'
  | 'settings'
  | 'check-updates'
  | 'search'
  | 'back'
  | 'toggle-player'
  | 'toggle-lyrics'
  | 'toggle-queue'
  | 'toggle-playback'
  | 'next'
  | 'previous'
  | 'seek-forward'
  | 'seek-backward'
  | 'volume-up'
  | 'volume-down'
  | 'toggle-shuffle'
  | 'repeat-off'
  | 'repeat-all'
  | 'repeat-one'
  | 'repository';

/** An item of the macOS menu bar, which the renderer describes in the app's language. */
export type AppMenuItem =
  | { type: 'separator' }
  | {
      label: string;
      role:
        | 'about'
        | 'services'
        | 'hide'
        | 'hideOthers'
        | 'unhide'
        | 'quit'
        | 'undo'
        | 'redo'
        | 'cut'
        | 'copy'
        | 'paste'
        | 'selectAll'
        | 'togglefullscreen'
        | 'minimize'
        | 'zoom'
        | 'close'
        | 'front';
    }
  | {
      label: string;
      command: AppMenuCommand;
      type?: 'checkbox' | 'radio';
      accelerator?: string;
      enabled?: boolean;
      checked?: boolean;
      /** Brings the window back first when it was closed. */
      showsWindow?: boolean;
    }
  | { label: string; role?: 'window' | 'help'; submenu: AppMenuItem[] };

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
    /** The macOS window buttons. */
    setButtonsVisible: (visible: boolean) => Promise<void>;
    isPointerOverButtons: () => Promise<boolean>;
    onFullscreenChange: (callback: (fullscreen: boolean) => void) => () => void;
  };
  readonly menu: {
    set: (items: AppMenuItem[]) => Promise<void>;
    onCommand: (callback: (command: AppMenuCommand) => void) => () => void;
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
