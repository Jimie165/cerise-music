import { useEffect, useState } from 'react';
import { onlineArtworkUrl } from '@shared/online-artwork';
import { resolveMediaPath } from '@/utils/mediaPath';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { SongMetadata } from '@/types';

export interface CoverArtwork {
  src: string | null;
  crossfade: boolean;
}

const emptyArtwork: CoverArtwork = { src: null, crossfade: false };

export function useCoverBackground(metadata: SongMetadata | null, isOpen: boolean) {
  const [artwork, setArtwork] = useState<CoverArtwork>(emptyArtwork);
  const [retryRevision, setRetryRevision] = useState(0);
  const coverPath = metadata?.cover_path ?? null;

  useEffect(() => {
    if (!isOpen || !onlineArtworkUrl(coverPath)) return;
    const retry = () => setRetryRevision((value) => value + 1);
    window.addEventListener('online', retry);
    window.addEventListener('app:retry-online-covers', retry);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('app:retry-online-covers', retry);
    };
  }, [coverPath, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    // The cover may finish decoding after the audio overlap has ended.
    const { autoMixEnabled, mixing } = usePlayerStore.getState();
    const crossfade = autoMixEnabled && mixing;

    const loadBg = async () => {
      if (!coverPath) {
        setArtwork(emptyArtwork);
        return;
      }

      const resolved = await resolveMediaPath(coverPath);
      if (cancelled) return;
      if (!resolved) {
        setArtwork(emptyArtwork);
        return;
      }

      const image = new Image();
      image.src = resolved;
      await image.decode();
      if (!cancelled)
        setArtwork((current) =>
          current.src === resolved ? current : { src: resolved, crossfade },
        );
    };

    void loadBg().catch((error: unknown) => {
      if (cancelled) return;
      console.error(error);
      setArtwork(emptyArtwork);
    });
    return () => {
      cancelled = true;
    };
  }, [coverPath, isOpen, retryRevision]);

  return artwork;
}
