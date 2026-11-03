import { toast } from 'react-hot-toast';
import { useNavigationStore } from '@/store/useNavigationStore';
import type {
  OnlineDetailTarget,
  OnlineTrack,
  MusicProvider,
  OnlineSearchSection,
} from '@/features/online-music/types';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';

export function isOnlineDetailTarget(data: unknown): data is OnlineDetailTarget {
  return (
    typeof data === 'object' &&
    data !== null &&
    'provider' in data &&
    ['netease', 'qq', 'kugou'].includes(String(data.provider)) &&
    'id' in data &&
    typeof data.id === 'string' &&
    'name' in data &&
    typeof data.name === 'string'
  );
}

export function openOnlineDetail(kind: 'album' | 'artist', target: OnlineDetailTarget) {
  const navigation = useNavigationStore.getState();
  if (navigation.currentPage !== 'online-music') navigation.navigate('online-music');
  useOnlineMusicSettings.getState().setProvider(target.provider);
  useNavigationStore.getState().push({
    type: kind === 'album' ? 'online_album_detail' : 'online_artist_detail',
    data: target,
  });
}

export function openOnlinePlaylist(target: OnlineDetailTarget) {
  const navigation = useNavigationStore.getState();
  if (navigation.currentPage !== 'online-music') navigation.navigate('online-music');
  else navigation.reset();
  useOnlineMusicSettings.getState().setProvider(target.provider);
  useNavigationStore.getState().setOnlinePlaylistTarget(target);
}

export function openOnlineArtistCollection(target: OnlineDetailTarget, tab: 'songs' | 'albums') {
  useNavigationStore.getState().push({ type: 'online_artist_detail', data: target, tab });
}

export function openOnlineSearchCollection(
  provider: MusicProvider,
  query: string,
  tab: Exclude<OnlineSearchSection, 'all'>,
) {
  useNavigationStore
    .getState()
    .push({ type: 'online_search_detail', data: { provider, id: query, name: query }, tab });
}

export function goBackOnlineDetail(): boolean {
  const navigation = useNavigationStore.getState();
  if (
    navigation.currentPage !== 'online-music' ||
    !navigation.activeOverlay?.type.startsWith('online_')
  )
    return false;
  navigation.pop();
  return true;
}

export async function openOnlineTrackDetail(
  track: OnlineTrack,
  kind: 'album' | 'artist',
  onNavigate?: () => void,
) {
  const origin = useNavigationStore.getState();
  try {
    if (kind === 'album') {
      if (!track.album_id) throw new Error('这首歌曲暂未提供专辑信息');
      openOnlineDetail(kind, { provider: track.provider, id: track.album_id, name: track.album });
    } else {
      let artists = track.artists;
      if (!artists?.length && track.album_id) {
        const detail = await onlineMusicService.album(track.provider, track.album_id);
        const current = useNavigationStore.getState();
        if (
          current.scrollKey !== origin.scrollKey ||
          current.activeOverlay !== origin.activeOverlay
        )
          return;
        artists = detail.tracks.find((item) => item.id === track.id)?.artists;
      }
      const artist = artists?.[0];
      if (!artist) throw new Error('这首歌曲暂未提供艺人信息');
      openOnlineDetail(kind, { provider: track.provider, ...artist });
    }
    onNavigate?.();
  } catch (error) {
    toast.error(
      typeof error === 'string'
        ? error
        : error instanceof Error
          ? error.message
          : '详情暂时无法打开',
    );
  }
}
