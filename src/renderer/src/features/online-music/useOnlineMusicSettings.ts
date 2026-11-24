import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MusicProvider, OnlineQuality } from '@/features/online-music/types';

interface OnlineMusicSettings {
  enabled: boolean;
  autoSwitchSource: boolean;
  preferDolbyAtmos: boolean;
  videoCovers: boolean;
  setVideoCovers: (enabled: boolean) => void;
  setPreferDolbyAtmos: (enabled: boolean) => void;
  setAutoSwitchSource: (enabled: boolean) => void;
  provider: MusicProvider;
  quality: OnlineQuality;
  trackQualities: Record<string, OnlineQuality>;
  setEnabled: (enabled: boolean) => void;
  setProvider: (provider: MusicProvider) => void;
  setQuality: (quality: OnlineQuality) => void;
  setTrackQuality: (path: string, quality: OnlineQuality | 'default') => void;
  qualityFor: (path: string) => OnlineQuality;
}

export const useOnlineMusicSettings = create<OnlineMusicSettings>()(
  persist(
    (set, get) => ({
      enabled: true,
      autoSwitchSource: false,
      preferDolbyAtmos: false,
      videoCovers: false,
      setVideoCovers: (videoCovers) => set({ videoCovers }),
      setPreferDolbyAtmos: (preferDolbyAtmos) => set({ preferDolbyAtmos }),
      setAutoSwitchSource: (autoSwitchSource) => set({ autoSwitchSource }),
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
        enabled,
        autoSwitchSource,
        preferDolbyAtmos,
        videoCovers,
        provider,
        quality,
        trackQualities,
      }) => ({
        enabled,
        autoSwitchSource,
        preferDolbyAtmos,
        videoCovers,
        provider,
        quality,
        trackQualities,
      }),
    },
  ),
);
