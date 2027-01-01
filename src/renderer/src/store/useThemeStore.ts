import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { applyLanguage } from '@/i18n/index';
import type { LanguageSetting } from '@/i18n/index';
import { generateThemeVariables, PRESET_COLORS } from '@/utils/themeColors';

type ThemeMode = 'light' | 'dark' | 'system';
type ReducedMotionMode = 'system' | 'on' | 'off';
export type PlayerEffectMode = 'performance' | 'animation';
export type LyricFloatMode = 'character' | 'word';
export type LyricFloatAmplitude = 'low' | 'medium' | 'high';

interface ThemeState {
  language: LanguageSetting;
  themeMode: ThemeMode;
  sourceColor: string;
  isCustomColor: boolean;
  isDark: boolean;
  reducedMotionMode: ReducedMotionMode;
  /** The mode resolved with the system preference. Styles read it from the root class. */
  reducedMotion: boolean;
  playerEffectMode: PlayerEffectMode;
  lyricFloatMode: LyricFloatMode;
  lyricFloatAmplitude: LyricFloatAmplitude;
  fullScreenMode: PlayerEffectMode;
  reactiveBackgroundEnabled: boolean;
  videoCoversEnabled: boolean;
  setVideoCoversEnabled: (enabled: boolean) => void;
  lyricLineBlendEnabled: boolean;
  /** Restore font kerning lost between per-character karaoke spans. */
  lyricKerningEnabled: boolean;
  /** Split multi-character CJK syllables so each character floats and is judged as a long tone on its own share of the time. */
  lyricCjkCharSplit: boolean;
  /** Animated lyrics draw settled rows through WebGL instead of blurred DOM layers. */
  gpuLyricsEnabled: boolean;
  lyricsScrollbarEnabled: boolean;
  lyricsTranslationVisible: boolean;
  lyricsTranslationLanguage: string;
  lyricsRomanizationVisible: boolean;
  artworkBackgroundEnabled: boolean;
  backgroundPlaybackSync: boolean;
  /** Sidebar destinations reopen where they were last scrolled. */
  keepScrollPosition: boolean;
  /** Playlist rows show the song source in place of the artist column (artist under the title). */
  playlistSourceColumn: boolean;

  setLanguage: (language: LanguageSetting) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setReducedMotionMode: (mode: ReducedMotionMode) => void;
  setPlayerEffectMode: (mode: PlayerEffectMode) => void;
  setLyricFloatMode: (mode: LyricFloatMode) => void;
  setLyricFloatAmplitude: (amplitude: LyricFloatAmplitude) => void;
  setFullScreenMode: (mode: PlayerEffectMode) => void;
  setReactiveBackgroundEnabled: (enabled: boolean) => void;
  setLyricsScrollbarEnabled: (enabled: boolean) => void;
  setLyricsTranslationLanguage: (language: string) => void;
  setLyricsTranslationVisible: (visible: boolean) => void;
  setLyricsRomanizationVisible: (visible: boolean) => void;
  setLyricLineBlendEnabled: (enabled: boolean) => void;
  setLyricKerningEnabled: (enabled: boolean) => void;
  setLyricCjkCharSplit: (enabled: boolean) => void;
  setGpuLyricsEnabled: (enabled: boolean) => void;
  setArtworkBackgroundEnabled: (enabled: boolean) => void;
  setBackgroundPlaybackSync: (enabled: boolean) => void;
  setKeepScrollPosition: (enabled: boolean) => void;
  setPlaylistSourceColumn: (enabled: boolean) => void;
  setSourceColor: (hex: string, isCustom?: boolean) => void;

  applyTheme: () => void;
  applyReducedMotion: () => void;
  init: () => () => void;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      language: 'system',
      themeMode: 'system',
      sourceColor: PRESET_COLORS[0].value,
      isCustomColor: false,
      isDark: false,
      reducedMotionMode: 'system',
      reducedMotion: false,
      playerEffectMode: 'animation',
      lyricFloatMode: 'word',
      lyricFloatAmplitude: 'medium',
      fullScreenMode: 'animation',
      reactiveBackgroundEnabled: true,
      videoCoversEnabled: true,
      setVideoCoversEnabled: (videoCoversEnabled) => set({ videoCoversEnabled }),
      lyricLineBlendEnabled: true,
      lyricKerningEnabled: true,
      lyricCjkCharSplit: true,
      gpuLyricsEnabled: false,
      lyricsScrollbarEnabled: true,
      lyricsTranslationVisible: true,
      lyricsTranslationLanguage: 'auto',
      lyricsRomanizationVisible: false,
      artworkBackgroundEnabled: true,
      backgroundPlaybackSync: true,
      keepScrollPosition: true,
      playlistSourceColumn: false,

      setLanguage: (language) => {
        set({ language });
        applyLanguage(language);
      },
      setThemeMode: (mode) => {
        set({ themeMode: mode });
        get().applyTheme();
      },
      setReducedMotionMode: (mode) => {
        set({ reducedMotionMode: mode });
        get().applyReducedMotion();
      },

      setPlayerEffectMode: (mode) => {
        set({ playerEffectMode: mode, fullScreenMode: mode });
      },
      setLyricFloatMode: (mode) => set({ lyricFloatMode: mode }),
      setLyricFloatAmplitude: (amplitude) => set({ lyricFloatAmplitude: amplitude }),

      setFullScreenMode: (mode) => {
        set({ playerEffectMode: mode, fullScreenMode: mode });
      },

      setReactiveBackgroundEnabled: (enabled) => {
        set({ reactiveBackgroundEnabled: enabled });
      },
      setLyricsScrollbarEnabled: (enabled) => set({ lyricsScrollbarEnabled: enabled }),
      setLyricsTranslationLanguage: (language) => set({ lyricsTranslationLanguage: language }),
      setLyricsTranslationVisible: (visible) => set({ lyricsTranslationVisible: visible }),
      setLyricsRomanizationVisible: (visible) => set({ lyricsRomanizationVisible: visible }),
      setLyricLineBlendEnabled: (enabled) => set({ lyricLineBlendEnabled: enabled }),
      setLyricKerningEnabled: (enabled) => set({ lyricKerningEnabled: enabled }),
      setLyricCjkCharSplit: (enabled) => set({ lyricCjkCharSplit: enabled }),
      setGpuLyricsEnabled: (enabled) => set({ gpuLyricsEnabled: enabled }),
      setArtworkBackgroundEnabled: (enabled) => set({ artworkBackgroundEnabled: enabled }),
      setBackgroundPlaybackSync: (enabled) => set({ backgroundPlaybackSync: enabled }),
      setKeepScrollPosition: (enabled) => set({ keepScrollPosition: enabled }),
      setPlaylistSourceColumn: (enabled) => set({ playlistSourceColumn: enabled }),

      setSourceColor: (hex, isCustom = false) => {
        if (get().sourceColor === hex && get().isCustomColor === isCustom) return;
        set({ sourceColor: hex, isCustomColor: isCustom });
        get().applyTheme();
      },

      applyTheme: () => {
        const { themeMode, sourceColor } = get();
        const root = window.document.documentElement;
        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

        let isDark: boolean;
        if (themeMode === 'dark') {
          isDark = true;
        } else if (themeMode === 'light') {
          isDark = false;
        } else {
          isDark = mediaQuery.matches;
        }

        if (isDark) {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }

        const variables = generateThemeVariables(sourceColor, isDark);
        Object.entries(variables).forEach(([key, value]) => {
          root.style.setProperty(key, value);
        });

        if (get().isDark !== isDark) set({ isDark });
      },

      applyReducedMotion: () => {
        const { reducedMotionMode } = get();
        const reducedMotion =
          reducedMotionMode === 'system'
            ? window.matchMedia(REDUCED_MOTION_QUERY).matches
            : reducedMotionMode === 'on';
        document.documentElement.classList.toggle('reduced-motion', reducedMotion);
        set({ reducedMotion });
      },

      init: () => {
        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        const { applyTheme } = get();

        applyTheme();

        const handleChange = (): void => {
          const { themeMode } = get();
          if (themeMode === 'system') {
            applyTheme();
          }
        };

        const motionQuery = window.matchMedia(REDUCED_MOTION_QUERY);
        mediaQuery.addEventListener('change', handleChange);
        motionQuery.addEventListener('change', get().applyReducedMotion);
        return () => {
          mediaQuery.removeEventListener('change', handleChange);
          motionQuery.removeEventListener('change', get().applyReducedMotion);
        };
      },
    }),
    {
      name: 'cerise-theme-storage',
      partialize: (state) => ({
        language: state.language,
        themeMode: state.themeMode,
        reducedMotionMode: state.reducedMotionMode,
        sourceColor: state.sourceColor,
        isCustomColor: state.isCustomColor,
        playerEffectMode: state.playerEffectMode,
        lyricFloatMode: state.lyricFloatMode,
        lyricFloatAmplitude: state.lyricFloatAmplitude,
        fullScreenMode: state.fullScreenMode,
        reactiveBackgroundEnabled: state.reactiveBackgroundEnabled,
        videoCoversEnabled: state.videoCoversEnabled,
        lyricLineBlendEnabled: state.lyricLineBlendEnabled,
        lyricKerningEnabled: state.lyricKerningEnabled,
        lyricCjkCharSplit: state.lyricCjkCharSplit,
        gpuLyricsEnabled: state.gpuLyricsEnabled,
        lyricsScrollbarEnabled: state.lyricsScrollbarEnabled,
        lyricsTranslationVisible: state.lyricsTranslationVisible,
        lyricsTranslationLanguage: state.lyricsTranslationLanguage,
        lyricsRomanizationVisible: state.lyricsRomanizationVisible,
        artworkBackgroundEnabled: state.artworkBackgroundEnabled,
        backgroundPlaybackSync: state.backgroundPlaybackSync,
        keepScrollPosition: state.keepScrollPosition,
        playlistSourceColumn: state.playlistSourceColumn,
      }),
      merge: (persisted, current) => {
        const persistedState = persisted as Partial<ThemeState> | undefined;
        const legacyMode = persistedState?.fullScreenMode as unknown;
        const persistedMode = persistedState?.playerEffectMode;
        const persistedAmplitude = persistedState?.lyricFloatAmplitude;
        const migratedMode = legacyMode === 'immersive' ? 'animation' : legacyMode;
        const playerEffectMode =
          persistedMode === 'animation' || persistedMode === 'performance'
            ? persistedMode
            : migratedMode === 'animation' || migratedMode === 'performance'
              ? migratedMode
              : current.playerEffectMode;

        return {
          ...current,
          ...persistedState,
          playerEffectMode,
          lyricFloatMode: persistedState?.lyricFloatMode === 'character' ? 'character' : 'word',
          lyricFloatAmplitude:
            persistedAmplitude === 'low' || persistedAmplitude === 'high'
              ? persistedAmplitude
              : 'medium',
          fullScreenMode: playerEffectMode,
          reactiveBackgroundEnabled:
            persistedState?.reactiveBackgroundEnabled ?? current.reactiveBackgroundEnabled,
          videoCoversEnabled:
            persistedState?.videoCoversEnabled ??
            useOnlineMusicSettings.getState().videoCovers ??
            current.videoCoversEnabled,
          lyricLineBlendEnabled:
            persistedState?.lyricLineBlendEnabled ?? current.lyricLineBlendEnabled,
          lyricKerningEnabled: persistedState?.lyricKerningEnabled !== false,
          lyricCjkCharSplit: persistedState?.lyricCjkCharSplit !== false,
          gpuLyricsEnabled: persistedState?.gpuLyricsEnabled === true,
          lyricsScrollbarEnabled: persistedState?.lyricsScrollbarEnabled !== false,
          lyricsTranslationVisible: persistedState?.lyricsTranslationVisible !== false,
          lyricsRomanizationVisible: persistedState?.lyricsRomanizationVisible === true,
          artworkBackgroundEnabled:
            persistedState?.artworkBackgroundEnabled ?? current.artworkBackgroundEnabled,
          backgroundPlaybackSync:
            persistedState?.backgroundPlaybackSync ?? current.backgroundPlaybackSync,
          keepScrollPosition: persistedState?.keepScrollPosition !== false,
          playlistSourceColumn: persistedState?.playlistSourceColumn === true,
        };
      },
    },
  ),
);
