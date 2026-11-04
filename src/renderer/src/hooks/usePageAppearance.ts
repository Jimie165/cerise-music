import { create } from 'zustand';
import { useThemeStore } from '@/store/useThemeStore';
import type { GlassAppearance } from '@/utils/liquidGlass';

/** Published by ContentTheme: whether the page's artwork theme is dark, null without one. */
export const usePageArtworkDark = create<{ dark: boolean | null }>(() => ({ dark: null }));

/**
 * Glass appearance that follows the page itself (its artwork theme, else the app theme) rather
 * than sampled pixels, so window chrome stays consistent and ignores transient overlays.
 */
export function usePageAppearance(): GlassAppearance {
  const artworkDark = usePageArtworkDark((state) => state.dark);
  const appDark = useThemeStore((state) => state.isDark);
  return (artworkDark ?? appDark) ? 'dark' : 'light';
}
