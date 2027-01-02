import { useTranslation } from 'react-i18next';
import { useMemo } from 'react';
import clsx from 'clsx';
import { IoPlay } from 'react-icons/io5';
import { circleButtonClassName } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import FavoriteArtistButton from '@/components/common/FavoriteArtistButton';
import SectionTitleButton from '@/components/common/SectionTitleButton';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import ArtistPortrait from '@/features/library/components/ArtistPortrait';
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
import { isMac } from '@/utils/platform';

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
  const { t } = useTranslation();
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
    <SectionTitleButton onClick={openOnline} className={titleClassName} twoLines={!standalone}>
      {name}
    </SectionTitleButton>
  ) : (
    <span
      className={clsx(
        standalone ? 'block truncate' : 'line-clamp-2 pb-[0.05em] wrap-anywhere',
        titleClassName,
      )}
    >
      {name}
    </span>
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
        tooltipText={t('player.more')}
        items={artist}
        context={standalone ? 'artist_detail' : 'library'}
        onPlay={onPlay}
        onShuffle={onShuffle}
      />
    </>
  );

  return (
    <section
      aria-label={name}
      className={
        standalone
          ? 'page-content-inset even-inset relative isolate'
          : 'main-content-query min-w-0 flex-1 pb-24 pl-6'
      }
    >
      {standalone ? (
        <>
          <DetailScrollHeader />
          <div className="flex justify-end gap-2 pt-3">{favoriteAndMore}</div>
          <header className="flex flex-col items-center pb-7">
            <ArtistPortrait
              artist={artist}
              className="size-36 ring-1 ring-black/6 dark:ring-white/8"
              iconClassName="text-6xl opacity-40"
            />
            <h2 className="mt-4 max-w-full">{title}</h2>
            <div className="mt-5 grid w-full max-w-110 grid-cols-2 gap-4">
              <button type="button" onClick={onPlay} className={wideButtonClassName}>
                <IoPlay className="text-[18px]" />
                {t('common.play')}
              </button>
              <button type="button" onClick={onShuffle} className={wideButtonClassName}>
                <ShuffleIcon className="text-[18px]" />
                {t('common.shuffle')}
              </button>
            </div>
          </header>
        </>
      ) : (
        <div
          data-artist-header
          className={clsx(
            'sticky z-45 flex items-start justify-between gap-x-4 pt-3 pb-4',
            isMac ? 'top-13' : 'top-21',
          )}
        >
          {/* Reaches up behind the page title, so the albums pass under a single blur. */}
          <div
            aria-hidden="true"
            className={clsx(
              'pointer-events-none absolute -right-5 bottom-0 -left-6 -z-10 bg-background/70 backdrop-blur-xl',
              isMac ? '-top-13' : '-top-21',
            )}
          />
          <h2 className="min-w-0">{title}</h2>
          <div className="mt-px flex shrink-0 items-center gap-2">
            <CustomTooltip text={t('common.play')}>
              <button
                type="button"
                aria-label={t('common.playItem', { name })}
                onClick={onPlay}
                className={actionButtonClassName}
              >
                <IoPlay className="text-[14px]" />
              </button>
            </CustomTooltip>
            <CustomTooltip text={t('common.shuffle')}>
              <button
                type="button"
                aria-label={t('common.shuffleItem', { name })}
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
