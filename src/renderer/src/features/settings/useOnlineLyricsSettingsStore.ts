import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { orderedLyricsProviders } from '@/services/onlineLyricsService';

interface OnlineLyricsSettings {
  autoFetchEnabled: boolean;
  setAutoFetchEnabled: (enabled: boolean) => void;
  searchOnOpenEnabled: boolean;
  setSearchOnOpenEnabled: (enabled: boolean) => void;
  amllGithubFallback: boolean;
  setAmllGithubFallback: (enabled: boolean) => void;
  providerOrder: string[];
  setProviderOrder: (order: string[]) => void;
}

export const useOnlineLyricsSettingsStore = create<OnlineLyricsSettings>()(
  persist(
    (set) => ({
      autoFetchEnabled: true,
      setAutoFetchEnabled: (autoFetchEnabled) => set({ autoFetchEnabled }),
      searchOnOpenEnabled: false,
      setSearchOnOpenEnabled: (searchOnOpenEnabled) => set({ searchOnOpenEnabled }),
      amllGithubFallback: true,
      setAmllGithubFallback: (amllGithubFallback) => set({ amllGithubFallback }),
      providerOrder: orderedLyricsProviders([]),
      setProviderOrder: (order) => set({ providerOrder: orderedLyricsProviders(order) }),
    }),
    {
      name: 'online-lyrics-settings',
      partialize: (state) => ({
        providerOrder: state.providerOrder,
        autoFetchEnabled: state.autoFetchEnabled,
        searchOnOpenEnabled: state.searchOnOpenEnabled,
        amllGithubFallback: state.amllGithubFallback,
      }),
    },
  ),
);
