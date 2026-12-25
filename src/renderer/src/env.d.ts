import type { DesktopApi } from '@shared/desktop-api.js';

declare global {
  interface ImportMetaEnv {
    /** The version in package.json. */
    readonly APP_VERSION: string;
  }
  interface Window {
    readonly cerise: DesktopApi;
  }
}
