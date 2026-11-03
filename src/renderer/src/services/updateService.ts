export const APP_VERSION = '0.1.0';

export interface AppRelease {
  version: string;
  url: string;
  name: string;
  notes: string | null;
  publishedAt: string | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestRelease: AppRelease;
  updateAvailable: boolean;
}

export const checkForAppUpdate = (): Promise<UpdateCheckResult> => {
  return Promise.resolve({
    currentVersion: APP_VERSION,
    latestRelease: {
      version: APP_VERSION,
      url: '',
      name: `Cerise Music v${APP_VERSION}`,
      notes: null,
      publishedAt: null,
    },
    updateAvailable: false,
  });
};
