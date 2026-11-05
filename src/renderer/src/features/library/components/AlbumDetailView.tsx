import AlbumDetailHeader from '@/features/library/components/AlbumDetailHeader';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useMemo } from 'react';
import { IoPlay, IoShuffle } from 'react-icons/io5';
import SongListView from '@/features/library/components/SongListView';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { SongMetadata } from '@/types';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { useDialogStore } from '@/store/useDialogStore';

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
}: AlbumDetailViewProps) {
  const openEditAlbum = useDialogStore((state) => state.openEditAlbum);

  const totalDuration = useMemo(() => {
    if (!album || !album.songs) return 0;
    return album.songs.reduce((acc, song) => acc + song.duration, 0);
  }, [album]);

  if (!album) return null;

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
          onOpenArtistByName && album.artist ? (
            <button
              type="button"
              onClick={() => onOpenArtistByName(album.artist)}
              className="text-left cursor-pointer hover:underline"
            >
              {album.artist}
            </button>
          ) : (
            album.artist
          )
        }
        cover={album.cover}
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
              className="flex items-center justify-center gap-1.5 h-9 min-w-[116px] px-5 rounded-full bg-primary hover:opacity-90 text-on-primary text-[14px] font-semibold transition-all active:scale-97"
            >
              <IoPlay className="text-[18px]" />
              播放
            </button>

            <button
              onClick={onShuffle}
              className="flex items-center justify-center gap-1.5 h-9 min-w-[116px] px-4 whitespace-nowrap rounded-full bg-primary hover:opacity-90 text-on-primary text-[14px] font-semibold transition-all active:scale-97"
            >
              <IoShuffle className="text-[16px]" />
              随机播放
            </button>

            <SmartMusicContextMenu
              className="ml-auto"
              buttonClassName="size-7 rounded-full bg-black/[0.06] dark:bg-white/[0.10] text-primary! hover:bg-black/[0.10] dark:hover:bg-white/[0.16] [&_svg]:size-4"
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
      <div className="flex-1 pb-20">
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
        <footer className="mt-6 pt-2 text-[13px] leading-[18px] text-on-surface-variant">
          {album.songs[0]?.year ? <p>{album.songs[0].year}年</p> : null}
          <p>
            {album.songs.length} 首歌曲、{formatDuration(totalDuration)}
          </p>
        </footer>
      </div>
    </div>
  );
}
