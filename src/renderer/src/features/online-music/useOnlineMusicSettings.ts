import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AudioCacheLimit } from '@shared/local-api';
import type { MusicProvider, OnlineQuality } from '@/features/online-music/types';

interface OnlineMusicSettings {
  listeningHistory: boolean;
  setListeningHistory: (value: boolean) => void;
  personalized: boolean;
  setPersonalized: (value: boolean) => void;
  enabled: boolean;
  addFavoritesToLibrary: boolean;
  addPlaylistSongsToLibrary: boolean;
  setAddFavoritesToLibrary: (value: boolean) => void;
  setAddPlaylistSongsToLibrary: (value: boolean) => void;
  autoSwitchSource: boolean;
  preferDolbyAtmos: boolean;
  /** Legacy preference, retained for profiles that have not saved appearance settings yet. */
  videoCovers?: boolean;
  setPreferDolbyAtmos: (enabled: boolean) => void;
  setAutoSwitchSource: (enabled: boolean) => void;
  /** Size limit of the song cache, in GB. */
  cacheLimit: AudioCacheLimit;
  setCacheLimit: (limit: AudioCacheLimit) => void;
  provider: MusicProvider;
  quality: OnlineQuality;
  trackQualities: Record<string, OnlineQuality>;
  setEnabled: (enabled: boolean) => void;
  setProvider: (provider: MusicProvider) => void;
  setQuality: (quality: OnlineQuality) => void;
  setTrackQuality: (path: string, quality: OnlineQuality | 'default') => void;
  qualityFor: (path: string) => OnlineQuality;
}

export const isPersonalizedActive = (
  state: Pick<OnlineMusicSettings, 'listeningHistory' | 'personalized'>,
) => state.listeningHistory && state.personalized;

export const useOnlineMusicSettings = create<OnlineMusicSettings>()(
  persist(
    (set, get) => ({
      listeningHistory: true,
      setListeningHistory: (listeningHistory) => set({ listeningHistory }),
      personalized: false,
      setPersonalized: (personalized) => set({ personalized }),
      enabled: true,
      addFavoritesToLibrary: true,
      addPlaylistSongsToLibrary: false,
      setAddFavoritesToLibrary: (addFavoritesToLibrary) => set({ addFavoritesToLibrary }),
      setAddPlaylistSongsToLibrary: (addPlaylistSongsToLibrary) =>
        set({ addPlaylistSongsToLibrary }),
      autoSwitchSource: false,
      preferDolbyAtmos: false,
      setPreferDolbyAtmos: (preferDolbyAtmos) => set({ preferDolbyAtmos }),
      setAutoSwitchSource: (autoSwitchSource) => set({ autoSwitchSource }),
      cacheLimit: 2,
      setCacheLimit: (cacheLimit) => set({ cacheLimit }),
      provider: 'netease',
      quality: 'high',
      trackQualities: {},
      setEnabled: (enabled) => set({ enabled }),
      setProvider: (provider) => set({ provider }),
      setQuality: (quality) => set({ quality }),
      setTrackQuality: (path, quality) =>
        set((state) => {
          const trackQualities = { ...state.trackQualities };
          if (quality === 'default') delete trackQualities[path];
          else trackQualities[path] = quality;
          return { trackQualities };
        }),
      qualityFor: (path) => get().trackQualities[path] ?? get().quality,
    }),
    {
      name: 'online-music-settings',
      partialize: ({
        listeningHistory,
        personalized,
        enabled,
        addFavoritesToLibrary,
        addPlaylistSongsToLibrary,
        autoSwitchSource,
        preferDolbyAtmos,
        videoCovers,
        cacheLimit,
        provider,
        quality,
        trackQualities,
      }) => ({
        listeningHistory,
        personalized,
        enabled,
        addFavoritesToLibrary,
        addPlaylistSongsToLibrary,
        autoSwitchSource,
        preferDolbyAtmos,
        videoCovers,
        cacheLimit,
        provider,
        quality,
        trackQualities,
      }),
    },
  ),
);
