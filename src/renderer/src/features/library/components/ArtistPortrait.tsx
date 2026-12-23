import { useEffect, useMemo, useRef } from 'react';
import clsx from 'clsx';
import CoverImage from '@/components/common/CoverImage';
import { paused } from '@/features/home/personalRequests';
import { loadArtistPortrait, useArtistPortraits } from '@/features/library/useArtistPortraits';
import {
  artistNameKey,
  findOnlineArtistTrack,
  type ArtistData,
} from '@/features/library/utils/grouping';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useLibraryStore } from '@/store/useLibraryStore';

/** The photo of an artist who is known online, otherwise the cover of one of their songs. */
export default function ArtistPortrait({
  artist,
  className,
  iconClassName,
}: {
  artist: ArtistData;
  /** Size and outline of the circle. */
  className: string;
  iconClassName?: string;
}) {
  const { name, songs, cover } = artist;
  const ref = useRef<HTMLSpanElement>(null);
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

  return (
    <span
      ref={ref}
      className={clsx(
        'block shrink-0 overflow-hidden rounded-full bg-surface-container',
        className,
      )}
    >
      <CoverImage
        fallback="artist"
        song={songs[0]}
        src={photo || cover}
        className="size-full object-cover"
        iconClassName={iconClassName}
      />
    </span>
  );
}
