import { useMemo } from 'react';
import clsx from 'clsx';
import { IoPlay } from 'react-icons/io5';
import { circleButtonClassName } from '@/components/common/circleButton';
import CoverImage from '@/components/common/CoverImage';
import CustomTooltip from '@/components/common/CustomTooltip';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import FavoriteArtistButton from '@/components/common/FavoriteArtistButton';
import SectionTitleButton from '@/components/common/SectionTitleButton';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/utils/grouping';
import {
  artistNameKey,
  buildAlbums,
  findOnlineArtistTrack,
} from '@/features/library/utils/grouping';
import { openOnlineDetail, openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { CoverTransitionSource } from '@/utils/viewTransition';

const actionButtonClassName = clsx(circleButtonClassName, 'size-7');
const wideButtonClassName =
  'flex h-11 items-center justify-center gap-2 rounded-full bg-on-surface/[0.07] text-[15px] font-semibold text-primary transition-[background-color,scale] hover:bg-on-surface/[0.11] active:scale-97';
const titleClassName = 'text-[26px] leading-7.5 font-bold tracking-[-0.02em] text-on-surface';

const albumYear = (album: AlbumData) =>
  album.songs.reduce((max, song) => Math.max(max, song.year ?? 0), 0);

interface ArtistAlbumsProps {
  artist: ArtistData;
  /** Fills a page of its own instead of the pane beside the artist list. */
  standalone?: boolean;
  onPlay: () => void;
  onShuffle: () => void;
  onPlayAlbum: (album: AlbumData) => void;
  onShuffleAlbum: (album: AlbumData) => void;
  onOpenAlbum: (album: AlbumData, source?: CoverTransitionSource) => void;
}

/** An artist's albums in the library. The name leads to the artist online, where there is one. */
export default function ArtistAlbums({
  artist,
  standalone = false,
  onPlay,
  onShuffle,
  onPlayAlbum,
  onShuffleAlbum,
  onOpenAlbum,
}: ArtistAlbumsProps) {
  const { name, songs } = artist;
  const albums = useMemo(
    () => buildAlbums(songs, 'name').sort((a, b) => albumYear(b) - albumYear(a)),
    [songs],
  );
  const loved = useLibraryStore((state) => state.favoriteArtists.get(artistNameKey(name)));
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);

  const track = findOnlineArtistTrack(songs, name);
  let openOnline: (() => void) | undefined;
  if (track) openOnline = () => void openOnlineTrackDetail(track, 'artist');
  else if (onlineEnabled && loved?.provider && loved.id) {
    const target = { provider: loved.provider, id: loved.id, name: loved.name };
    openOnline = () => openOnlineDetail('artist', target);
  }

  const title = openOnline ? (
    <SectionTitleButton onClick={openOnline} className={titleClassName}>
      {name}
    </SectionTitleButton>
  ) : (
    <span className={clsx('block truncate', titleClassName)}>{name}</span>
  );
  const favoriteAndMore = (
    <>
      <FavoriteArtistButton
        artist={loved ?? { name, provider: null, id: null, cover: null }}
        className="size-7"
      />
      <SmartMusicContextMenu
        variant="clean"
        buttonClassName={clsx(actionButtonClassName, 'text-primary! [&_svg]:size-4')}
        tooltipText="更多"
        items={artist}
        context="library"
        onPlay={onPlay}
        onShuffle={onShuffle}
        hideSelect
      />
    </>
  );

  return (
    <section
      aria-label={name}
      className={
        standalone
          ? 'page-content-inset relative isolate'
          : 'main-content-query min-w-0 flex-1 pb-24 pl-6'
      }
    >
      {standalone ? (
        <>
          <DetailScrollHeader />
          <div className="flex justify-end gap-2 pt-3">{favoriteAndMore}</div>
          <header className="flex flex-col items-center pb-7">
            <div className="size-36 overflow-hidden rounded-full bg-surface-container ring-1 ring-black/6 dark:ring-white/8">
              <CoverImage
                fallback="artist"
                song={songs[0]}
                src={artist.cover}
                className="size-full object-cover"
                iconClassName="text-6xl opacity-40"
              />
            </div>
            <h2 className="mt-4 max-w-full">{title}</h2>
            <div className="mt-5 grid w-full max-w-110 grid-cols-2 gap-4">
              <button type="button" onClick={onPlay} className={wideButtonClassName}>
                <IoPlay className="text-[18px]" />
                播放
              </button>
              <button type="button" onClick={onShuffle} className={wideButtonClassName}>
                <ShuffleIcon className="text-[18px]" />
                随机播放
              </button>
            </div>
          </header>
        </>
      ) : (
        <div
          data-artist-header
          className="sticky top-21 z-45 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 pb-4"
        >
          {/* Reaches up behind the page title, so the albums pass under a single blur. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-21 -right-5 bottom-0 -left-6 -z-10 bg-background/70 backdrop-blur-xl"
          />
          <h2 className="min-w-0 max-w-full">{title}</h2>
          <div className="flex items-center gap-2">
            <CustomTooltip text="播放">
              <button
                type="button"
                aria-label={`播放 ${name}`}
                onClick={onPlay}
                className={actionButtonClassName}
              >
                <IoPlay className="text-[14px]" />
              </button>
            </CustomTooltip>
            <CustomTooltip text="随机播放">
              <button
                type="button"
                aria-label={`随机播放 ${name}`}
                onClick={onShuffle}
                className={actionButtonClassName}
              >
                <ShuffleIcon className="text-[15px]" />
              </button>
            </CustomTooltip>
            {favoriteAndMore}
          </div>
        </div>
      )}
      <AlbumGridView
        key={name}
        coverScope={standalone ? `artist-albums-${name}` : 'library-artist-albums'}
        albums={albums}
        hideArtist
        onPlayAlbum={onPlayAlbum}
        onShuffleAlbum={onShuffleAlbum}
        onOpenAlbum={onOpenAlbum}
      />
    </section>
  );
}
