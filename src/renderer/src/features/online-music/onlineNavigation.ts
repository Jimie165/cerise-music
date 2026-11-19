import { toast } from 'react-hot-toast';
import { useNavigationStore } from '@/store/useNavigationStore';
import type {
  OnlineDetailTarget,
  OnlinePlaylist,
  OnlineTrack,
  MusicProvider,
  OnlineSearchSection,
  OnlineArtistDetail,
  OnlineArtist,
} from '@/features/online-music/types';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import type { CoverTransitionSource } from '@/utils/viewTransition';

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
  useNavigationStore.getState().push({
    type: kind === 'album' ? 'online_album_detail' : 'online_artist_detail',
    data: target,
  });
}

export type OnlinePlaylistTarget = OnlineDetailTarget & {
  playlist?: OnlinePlaylist;
  /** Songs of a generated collection that has no platform playlist behind it. */
  tracks?: OnlineTrack[];
};

export function openOnlinePlaylist(
  target: OnlinePlaylistTarget,
  transitionSource?: CoverTransitionSource,
) {
  useNavigationStore
    .getState()
    .push({ type: 'online_playlist_detail', data: target, transitionSource });
}

export type OnlineArtistCollectionTarget = OnlineDetailTarget & {
  artistSnapshot?: OnlineArtistDetail;
};

export function openOnlineArtistCollection(
  target: OnlineDetailTarget,
  tab: 'songs' | 'albums',
  artist?: OnlineArtistDetail,
) {
  const data: OnlineArtistCollectionTarget =
    tab === 'songs' && artist ? { ...target, artistSnapshot: artist } : target;
  useNavigationStore.getState().push({ type: 'online_artist_detail', data, tab });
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

type OnlineRecommendationTarget = {
  provider: MusicProvider;
  accountId: string;
};

export function isOnlineRecommendationTarget(data: unknown): data is OnlineRecommendationTarget {
  return (
    typeof data === 'object' &&
    data !== null &&
    'provider' in data &&
    ['netease', 'qq', 'kugou'].includes(String(data.provider)) &&
    'accountId' in data &&
    typeof data.accountId === 'string'
  );
}

export function openOnlineReleases(provider: MusicProvider, accountId: string) {
  useNavigationStore.getState().push({
    type: 'online_releases',
    data: { provider, accountId, id: accountId },
  });
}

type OnlineFollowedArtistsTarget = OnlineRecommendationTarget & { artists: OnlineArtist[] };

export function isOnlineFollowedArtistsTarget(data: unknown): data is OnlineFollowedArtistsTarget {
  return isOnlineRecommendationTarget(data) && 'artists' in data && Array.isArray(data.artists);
}

export function openOnlineFollowedArtists(
  provider: MusicProvider,
  accountId: string,
  artists: OnlineArtist[],
) {
  useNavigationStore.getState().push({
    type: 'online_followed_artists',
    data: { provider, accountId, id: accountId, artists },
  });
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
        if (!artists?.length && detail.album.artists.length === 1) artists = detail.album.artists;
      }
      // An artist without an id has no page to open.
      const artist = artists?.find((item) => item.id);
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
