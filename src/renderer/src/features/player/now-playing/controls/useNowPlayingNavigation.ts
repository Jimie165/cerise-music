import { openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import type { NowPlayingControlsSectionProps } from '@/features/player/now-playing/controls/NowPlayingControlTypes';

export function useNowPlayingNavigation({
  metadata,
  onClose,
  push,
}: Pick<NowPlayingControlsSectionProps, 'metadata' | 'onClose' | 'push'>) {
  const canNavigate = !!metadata && (typeof metadata.id === 'number' || Boolean(metadata.online));

  const handleOpenArtist = () => {
    if (!metadata?.artist || !canNavigate) return;
    if (metadata.online) {
      void openOnlineTrackDetail(metadata.online, 'artist', onClose);
      return;
    }
    push({
      type: 'artist_detail',
      data: { name: metadata.artist, count: 0, albumCount: 0, songs: [], cover: null },
    });
    window.setTimeout(() => onClose(), 0);
  };

  const handleOpenAlbum = () => {
    if (!metadata?.album || !canNavigate) return;
    if (metadata.online) {
      void openOnlineTrackDetail(metadata.online, 'album', onClose);
      return;
    }
    push({
      type: 'album_detail',
      data: {
        name: metadata.album,
        artist: metadata.artist,
        songs: [],
        cover: metadata.cover_path || null,
        count: 0,
      },
    });
    window.setTimeout(() => onClose(), 0);
  };

  return { canNavigate, handleOpenArtist, handleOpenAlbum };
}
