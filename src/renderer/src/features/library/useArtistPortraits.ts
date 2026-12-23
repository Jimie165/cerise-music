import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { personalRequest } from '@/features/home/personalRequests';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import type { MusicProvider } from '@shared/music-catalog';

/** Photos rarely change, and an artist without one is asked about again as seldom. */
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

interface ArtistPortraits {
  /** By `provider/id`; an empty cover means that the platform has no photo. */
  portraits: Record<string, { cover: string; checkedAt: number }>;
}

/** Photos of library artists, kept so that they show at once and offline. */
export const useArtistPortraits = create<ArtistPortraits>()(
  persist(() => ({ portraits: {} }), { name: 'artist-portraits' }),
);

/** Looks a photo up in the paced request queue, unless `wanted` has ended before its turn. */
export async function loadArtistPortrait(
  provider: MusicProvider,
  id: string,
  wanted: () => boolean,
): Promise<void> {
  const key = `${provider}/${id}`;
  const isFresh = () =>
    Date.now() - (useArtistPortraits.getState().portraits[key]?.checkedAt ?? 0) < MAX_AGE;
  if (isFresh()) return;
  const cover = await personalRequest(
    provider,
    () => wanted() && !isFresh() && useOnlineMusicSettings.getState().enabled,
    () => window.cerise.online.catalog('personalArtistCover', provider, id, 1),
    'background',
  );
  useArtistPortraits.setState(({ portraits }) => ({
    portraits: { ...portraits, [key]: { cover, checkedAt: Date.now() } },
  }));
}
