import { useTranslation } from 'react-i18next';
import AlbumDetailHeader from '@/features/library/components/AlbumDetailHeader';
import {
  findIncompleteOnlineAlbum,
  useOnlineAlbumSizes,
} from '@/features/library/onlineAlbumSizes';
import { findOnlineArtistTrack } from '@/features/library/utils/grouping';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import { openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import { formatTotalDuration } from '@/utils/time';
import { useSelectionStore } from '@/store/useSelectionStore';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useMemo } from 'react';
import SongListView from '@/features/library/components/SongListView';
import { detailActionButtonClassName } from '@/components/common/DetailHeader';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { SongMetadata } from '@/types';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { useDialogStore } from '@/store/useDialogStore';
import MoreByArtistShelf from '@/components/common/MoreByArtistShelf';
import CoverImage from '@/components/common/CoverImage';
import CardPlayButton from '@/components/common/CardPlayButton';
import SharedCover from '@/components/common/SharedCover';
import SectionTitleButton from '@/components/common/SectionTitleButton';

interface AlbumDetailViewProps {
  transitionSource?: CoverTransitionSource;
  album: AlbumData;
  onPlay: (
    song: SongMetadata,
    index: number,
    options?: { restartIfCurrent?: boolean; disableShuffle?: boolean },
  ) => void;
  onPlayAll: () => void;
  onShuffle: () => void;
  onDeleteSong?: (song: SongMetadata) => void;
  onAlbumDeleted?: () => void;
  onOpenArtistByName?: (name: string) => void;
  onOpenAlbumByName?: (name: string) => void;
  moreAlbums: AlbumData[];
  onOpenAlbum: (album: AlbumData, source?: CoverTransitionSource) => void;
  onPlayAlbum: (album: AlbumData) => void;
  /** Only when the artist has more albums than the shelf shows. */
  onOpenArtistAlbums?: () => void;
}

export default function AlbumDetailView({
  album,
  onPlay,
  onPlayAll,
  onShuffle,
  onDeleteSong,
  onAlbumDeleted,
  onOpenArtistByName,
  transitionSource,
  moreAlbums,
  onOpenAlbum,
  onPlayAlbum,
  onOpenArtistAlbums,
}: AlbumDetailViewProps) {
  const { t } = useTranslation();
  const openEditAlbum = useDialogStore((state) => state.openEditAlbum);
  const clearSelection = useSelectionStore((state) => state.clearSelection);
  const albumSizes = useOnlineAlbumSizes((state) => state.sizes);

  const totalDuration = useMemo(() => {
    if (!album || !album.songs) return 0;
    return album.songs.reduce((acc, song) => acc + song.duration, 0);
  }, [album]);

  if (!album) return null;

  const track = findOnlineArtistTrack(album.songs, album.artist);
  const incompleteAlbum = findIncompleteOnlineAlbum(album.songs, albumSizes);

  return (
    <div className="page-content-inset flex flex-col h-full relative isolate">
      <DetailScrollHeader />

      <AlbumDetailHeader
        name={album.name}
        artist={
          track?.artists?.length ? (
            <OnlineArtistLinks
              artists={track.artists}
              provider={track.provider}
              onNavigate={clearSelection}
            />
          ) : onOpenArtistByName && album.artist ? (
            <button
              type="button"
              onClick={() => {
                if (track) void openOnlineTrackDetail(track, 'artist', clearSelection);
                else onOpenArtistByName(album.artist);
              }}
              className="text-left cursor-pointer hover:underline"
            >
              {album.artist}
            </button>
          ) : (
            album.artist
          )
        }
        cover={album.cover}
        coverPreview={album.coverPreview}
        song={album.songs[0]}
        transitionSource={transitionSource}
        metadata={
          <>
            {album.songs[0]?.genre && <span>{album.songs[0].genre}</span>}
            {album.songs[0]?.genre && album.songs[0].year ? <span>·</span> : null}
            {album.songs[0]?.year ? (
              <span>{t('common.year', { year: album.songs[0].year })}</span>
            ) : null}
          </>
        }
        onPlay={onPlayAll}
        onShuffle={onShuffle}
        menu={
          <SmartMusicContextMenu
            className="ml-auto"
            buttonClassName={`${detailActionButtonClassName} text-primary! [&_svg]:size-5`}
            variant="clean"
            tooltipText={t('player.more')}
            items={album}
            context="album_detail"
            onPlay={onPlayAll}
            onShuffle={onShuffle}
            onEdit={() => openEditAlbum(album)}
            onDeleted={onAlbumDeleted}
            hideSelect
          />
        }
      />

      {/* Song List */}
      <div className="flex-1">
        <SongListView
          songs={album.songs}
          onPlay={onPlay}
          onDelete={onDeleteSong}
          enableDelete={!!onDeleteSong}
          hideCover={true}
          hideArtist={true}
          hideAlbum={true}
          disableSort={true}
          onOpenArtist={onOpenArtistByName}
          context="album_detail"
          footerSpacerClassName="h-2"
        />
        <footer className="mt-6 pt-2 text-[13px] leading-4.5 text-on-surface-variant">
          {album.songs[0]?.year ? <p>{t('common.year', { year: album.songs[0].year })}</p> : null}
          <p>
            {t('common.songsAndDuration', {
              count: album.songs.length,
              duration: formatTotalDuration(totalDuration),
            })}
          </p>
        </footer>
        {incompleteAlbum && (
          <SectionTitleButton
            className="mt-8 text-[13px] leading-4.5 font-semibold text-on-surface-variant"
            onClick={() => void openOnlineTrackDetail(incompleteAlbum, 'album', clearSelection)}
          >
            {t('library.showCompleteAlbum')}
          </SectionTitleButton>
        )}
      </div>

      {moreAlbums.length > 0 && (
        <MoreByArtistShelf artist={album.artist} onOpenAll={onOpenArtistAlbums}>
          {moreAlbums.map((item) => {
            const year = Math.max(0, ...item.songs.map((song) => song.year ?? 0));
            return (
              <article
                key={item.name}
                data-music-context-target
                data-history-target={`album:${item.artist}:${item.name}`}
                className="album-card"
              >
                <SharedCover
                  data-shelf-cover
                  layoutId={`more-by-artist-${item.artist}-${item.name}`}
                  className="group/cover relative aspect-square w-full overflow-hidden rounded-cover apple-lockup-shadow bg-surface-container"
                >
                  <CoverImage
                    song={item.songs[0]}
                    src={item.cover}
                    className="absolute inset-0 size-full"
                    iconClassName="text-6xl opacity-40"
                  />
                  <button
                    type="button"
                    aria-label={t('library.goToAlbum', { name: item.name })}
                    onClick={(event) =>
                      onOpenAlbum(
                        item,
                        getCoverTransitionSource(event.currentTarget.closest('article')!),
                      )
                    }
                    className="absolute inset-0 cursor-pointer focus-visible:outline-primary focus-visible:outline-offset-[-3px]"
                  />
                  <div className="cover-reveal pointer-events-none absolute inset-0 group-hover/cover:reveal-cover-actions group-focus-within/cover:reveal-cover-actions">
                    <CardPlayButton
                      variant="cover"
                      onClick={() => onPlayAlbum(item)}
                      className="pointer-events-auto"
                    />
                    <SmartMusicContextMenu
                      className="pointer-events-auto absolute bottom-3 right-3"
                      variant="cover"
                      tooltipText={t('player.more')}
                      items={item}
                      context="library"
                      onPlay={() => onPlayAlbum(item)}
                      onEdit={() => openEditAlbum(item)}
                      hideSelect
                    />
                  </div>
                </SharedCover>
                <button
                  type="button"
                  onClick={(event) =>
                    onOpenAlbum(
                      item,
                      getCoverTransitionSource(event.currentTarget.closest('article')!),
                    )
                  }
                  className="album-card-name cursor-pointer"
                >
                  {item.name}
                </button>
                {year > 0 && <span className="detail-secondary">{t('common.year', { year })}</span>}
              </article>
            );
          })}
        </MoreByArtistShelf>
      )}
    </div>
  );
}
