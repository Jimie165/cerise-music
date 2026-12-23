import AlbumDetailHeader from '@/features/library/components/AlbumDetailHeader';
import { findOnlineArtistTrack } from '@/features/library/utils/grouping';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import { openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import { useSelectionStore } from '@/store/useSelectionStore';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useMemo } from 'react';
import { IoPlay } from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import SongListView from '@/features/library/components/SongListView';
import { circleButtonClassName } from '@/components/common/circleButton';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { SongMetadata } from '@/types';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { useDialogStore } from '@/store/useDialogStore';
import MoreByArtistShelf from '@/components/common/MoreByArtistShelf';
import CoverImage from '@/components/common/CoverImage';
import CardPlayButton from '@/components/common/CardPlayButton';
import SharedCover from '@/components/common/SharedCover';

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
  const openEditAlbum = useDialogStore((state) => state.openEditAlbum);
  const clearSelection = useSelectionStore((state) => state.clearSelection);

  const totalDuration = useMemo(() => {
    if (!album || !album.songs) return 0;
    return album.songs.reduce((acc, song) => acc + song.duration, 0);
  }, [album]);

  if (!album) return null;

  const track = findOnlineArtistTrack(album.songs, album.artist);

  const formatDuration = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0) {
      return `${h} 小时 ${m} 分钟`;
    }
    return `${m} 分钟`;
  };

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
            {album.songs[0]?.year ? <span>{album.songs[0].year}年</span> : null}
          </>
        }
        actions={
          <>
            <button
              onClick={onPlayAll}
              className="flex items-center justify-center gap-1.5 h-9 min-w-29 px-5 rounded-full bg-primary hover:opacity-90 text-on-primary text-[14px] font-semibold transition-all active:scale-97"
            >
              <IoPlay className="text-[18px]" />
              播放
            </button>

            <button
              onClick={onShuffle}
              className="flex items-center justify-center gap-1.5 h-9 min-w-29 px-4 whitespace-nowrap rounded-full bg-primary hover:opacity-90 text-on-primary text-[14px] font-semibold transition-all active:scale-97"
            >
              <ShuffleIcon className="text-[16px]" />
              随机播放
            </button>

            <SmartMusicContextMenu
              className="ml-auto"
              buttonClassName={`${circleButtonClassName} size-7 text-primary! [&_svg]:size-4`}
              variant="clean"
              tooltipText="更多"
              items={album}
              context="album_detail"
              onPlay={onPlayAll}
              onShuffle={onShuffle}
              onEdit={() => openEditAlbum(album)}
              onDeleted={onAlbumDeleted}
              hideSelect
            />
          </>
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
          {album.songs[0]?.year ? <p>{album.songs[0].year}年</p> : null}
          <p>
            {album.songs.length} 首歌曲、{formatDuration(totalDuration)}
          </p>
        </footer>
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
                    aria-label={`前往专辑 ${item.name}`}
                    onClick={(event) =>
                      onOpenAlbum(
                        item,
                        getCoverTransitionSource(event.currentTarget.closest('article')!),
                      )
                    }
                    className="absolute inset-0 focus-visible:outline-primary focus-visible:outline-offset-[-3px]"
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
                      tooltipText="更多"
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
                  className="album-card-name"
                >
                  {item.name}
                </button>
                {year > 0 && <span className="detail-secondary">{year}年</span>}
              </article>
            );
          })}
        </MoreByArtistShelf>
      )}
    </div>
  );
}
