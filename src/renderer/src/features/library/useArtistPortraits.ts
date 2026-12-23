import { useEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { paused, personalRequest } from '@/features/home/personalRequests';
import { artistNameKey, findOnlineArtistTrack } from '@/features/library/utils/grouping';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { SongMetadata } from '@/types';
import type { MusicProvider } from '@shared/music-catalog';

/** Photos rarely change, and an artist without one is asked about again as seldom. */
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

interface ArtistPortraits {
  /** By `provider/id`; an empty cover means that the platform has no photo. */
  portraits: Record<string, { cover: string; checkedAt: number }>;
}

/** Photos of library artists, kept so that they show at once and offline. */
const useArtistPortraits = create<ArtistPortraits>()(
  persist(() => ({ portraits: {} }), { name: 'artist-portraits' }),
);

/** Looks a photo up in the paced request queue, unless `wanted` has ended before its turn. */
async function loadArtistPortrait(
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

/** The photo of an artist who is known online, looked up once the element of `ref` is on screen. */
export function useArtistPhoto<T extends HTMLElement>(name: string, songs: SongMetadata[]) {
  const ref = useRef<T>(null);
  const enabled = useOnlineMusicSettings((state) => state.enabled);
  const loved = useLibraryStore((state) => state.favoriteArtists.get(artistNameKey(name)));
  const track = useMemo(() => findOnlineArtistTrack(songs, name), [songs, name]);
  // A joint credit links to each of its artists, none of whom stands for all of them.
  const link = track?.artists?.find(
    (each, _, links) => links.length === 1 || artistNameKey(each.name) === artistNameKey(name),
  );
  const provider = link?.id ? track?.provider : loved?.provider;
  const id = link?.id || loved?.id;
  const known = useArtistPortraits((state) => state.portraits[`${provider}/${id}`]?.cover);
  const photo = enabled ? known || loved?.cover : undefined;

  useEffect(() => {
    if (!enabled || !provider || !id || !ref.current) return;
    let visible = false;
    const observer = new IntersectionObserver((entries) => {
      visible = entries.at(-1)!.isIntersecting;
      if (visible)
        loadArtistPortrait(provider, id, () => visible).catch((error: unknown) => {
          if (error !== paused) console.warn('艺人照片加载失败', error);
        });
    });
    observer.observe(ref.current);
    return () => {
      visible = false;
      observer.disconnect();
    };
  }, [enabled, provider, id]);

  return { ref, photo };
}
