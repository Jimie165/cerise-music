import type { UpdateCheckResult } from '@shared/desktop-api';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'check-failed'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'download-failed'
  | 'downloaded';

interface UpdateState {
  autoCheckEnabled: boolean;
  status: UpdateStatus;
  latestVersion: string;
  downloadPercent: number;
  setAutoCheckEnabled: (enabled: boolean) => void;
  checkForUpdates: () => Promise<UpdateCheckResult>;
  downloadUpdate: () => Promise<void>;
}

export const useUpdateStore = create<UpdateState>()(
  persist(
    (set) => ({
      autoCheckEnabled: true,
      status: 'idle',
      latestVersion: '',
      downloadPercent: 0,
      setAutoCheckEnabled: (enabled) => set({ autoCheckEnabled: enabled }),
      checkForUpdates: async () => {
        set({ status: 'checking' });
        try {
          const result = await window.cerise.update.check();
          set({
            status: result.updateAvailable ? 'available' : 'up-to-date',
            latestVersion: result.latestVersion,
          });
          return result;
        } catch (error) {
          set({ status: 'check-failed' });
          throw error;
        }
      },
      downloadUpdate: async () => {
        set({ status: 'downloading', downloadPercent: 0 });
        const stopProgress = window.cerise.update.onProgress((percent) =>
          set({ downloadPercent: percent }),
        );
        try {
          await window.cerise.update.download();
          set({ status: 'downloaded' });
        } catch (error) {
          set({ status: 'download-failed' });
          throw error;
        } finally {
          stopProgress();
        }
      },
    }),
    {
      name: 'update-preferences',
      partialize: (state) => ({ autoCheckEnabled: state.autoCheckEnabled }),
    },
  ),
);
