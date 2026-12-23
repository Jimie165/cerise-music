import { openSongAlbum, openSongArtist } from '@/features/library/libraryNavigation';
import type { NowPlayingControlsSectionProps } from '@/features/player/now-playing/controls/NowPlayingControlTypes';

export function useNowPlayingNavigation({
  metadata,
  onClose,
}: Pick<NowPlayingControlsSectionProps, 'metadata' | 'onClose'>) {
  const canNavigate = !!metadata && (typeof metadata.id === 'number' || Boolean(metadata.online));

  const handleOpenArtist = () => {
    if (!metadata?.artist || !canNavigate) return;
    openSongArtist(metadata, onClose);
  };

  const handleOpenAlbum = () => {
    if (!metadata?.album || !canNavigate) return;
    openSongAlbum(metadata, { onNavigate: onClose });
  };

  return { canNavigate, handleOpenArtist, handleOpenAlbum };
}
