import HorizontalShelf from '@/components/common/HorizontalShelf';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import { LazySmartMusicContextMenu } from '@/components/common/SmartMusicContextMenu';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import type { SongMetadata } from '@/types';

export default function SongShelf({
  songs,
  onPlay,
  subtitle = 'album',
  label = '歌曲排行',
}: {
  songs: SongMetadata[];
  onPlay: (index: number) => void;
  subtitle?: 'album' | 'artist';
  label?: string;
}) {
  const columns = Array.from({ length: Math.ceil(songs.length / 3) }, (_, index) =>
    songs.slice(index * 3, index * 3 + 3),
  );
  return (
    <HorizontalShelf
      label={label}
      className={subtitle === 'artist' ? 'song-shelf song-shelf-with-artists' : 'song-shelf'}
    >
      {columns.map((column, columnIndex) => (
        <div className="shelf-song-column" key={columnIndex}>
          {column.map((song, rowIndex) => {
            const index = columnIndex * 3 + rowIndex;
            return (
              <div
                role="presentation"
                data-history-target={song.path}
                data-music-context-target
                className="shelf-song group"
                key={`${song.path}:${index}`}
                onClick={() => onPlay(index)}
              >
                <SongCoverOverlay
                  song={song}
                  className="shelf-song-cover rounded-cover-sm"
                  onPlay={() => onPlay(index)}
                />
                <div className="shelf-song-text">
                  <button type="button" className="shelf-song-title">
                    {song.title}
                  </button>
                  <span className="shelf-song-subtitle">
                    {subtitle === 'artist' ? (
                      song.online?.artists?.length ? (
                        <OnlineArtistLinks
                          artists={song.online.artists}
                          provider={song.online.provider}
                        />
                      ) : (
                        song.artist
                      )
                    ) : (
                      song.album
                    )}
                  </span>
                </div>
                <LazySmartMusicContextMenu
                  items={song}
                  context={subtitle === 'album' ? 'artist_detail' : 'other'}
                  hideSelect
                  onPlay={() => onPlay(index)}
                  variant="clean"
                  buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary! hover:opacity-100!"
                  tooltipText="更多操作"
                />
              </div>
            );
          })}
        </div>
      ))}
    </HorizontalShelf>
  );
}
