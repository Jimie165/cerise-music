import type { ReactNode } from 'react';
import { IoShuffle } from 'react-icons/io5';
import type { SongMetadata } from '@/types';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/components/ArtistGridView';
import CustomTooltip from '@/components/common/CustomTooltip';

interface LibraryToolbarProps {
  currentTab: 'songs' | 'albums' | 'artists';
  librarySongs: SongMetadata[];
  albums: AlbumData[];
  artists: ArtistData[];
  onShufflePlay: (songs: SongMetadata[]) => void;
  sortControl: ReactNode;
}

export default function LibraryToolbar({
  currentTab,
  librarySongs,
  albums,
  artists,
  onShufflePlay,
  sortControl,
}: LibraryToolbarProps) {
  return (
    <>
      <CustomTooltip text="随机播放" placement="bottom">
        <button
          type="button"
          aria-label="随机播放"
          onClick={() => {
            let songsToPlay: SongMetadata[] = [];
            if (currentTab === 'songs') {
              songsToPlay = [...librarySongs];
            } else if (currentTab === 'albums' && albums.length > 0) {
              songsToPlay = albums.flatMap((a) => a.songs);
            } else if (currentTab === 'artists' && artists.length > 0) {
              songsToPlay = artists.flatMap((a) => a.songs);
            }

            if (songsToPlay.length > 0) {
              onShufflePlay(songsToPlay);
            }
          }}
          className="flex size-8 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-menu-hover hover:text-on-surface active:scale-95"
        >
          <IoShuffle className="text-[18px]" />
        </button>
      </CustomTooltip>
      {sortControl}
    </>
  );
}
