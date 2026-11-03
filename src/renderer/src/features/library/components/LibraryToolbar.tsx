import type { ReactNode } from 'react';
import { MdShuffle } from 'react-icons/md';
import type { SongMetadata } from '@/types';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/components/ArtistGridView';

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
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="ml-auto flex items-center gap-2">
        <button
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
          className="flex h-8 items-center gap-1.5 px-4 rounded-[6px] bg-primary hover:opacity-90 text-on-primary font-semibold text-[13px] transition-all active:scale-97"
        >
          <MdShuffle className="text-[16px]" />
          随机播放
        </button>
        {sortControl}
      </div>
    </div>
  );
}
