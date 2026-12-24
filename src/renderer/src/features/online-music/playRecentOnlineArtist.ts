import { toast } from 'react-hot-toast';
import { playbackActions } from '@/hooks/playback/playbackActions';
import {
  fetchAllArtistSongs,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import type { RecentItem } from '@/types';
import { errorMessage } from '@/utils/errorMessage';

export async function playRecentOnlineArtist(item: RecentItem, shuffle = false) {
  try {
    const url = new URL(item.id);
    const provider = url.hostname;
    if (provider !== 'qq' && provider !== 'netease' && provider !== 'kugou')
      throw new Error('无效的在线艺人来源');
    const id = decodeURIComponent(url.pathname.slice(1));
    const tracks = await fetchAllArtistSongs(provider, id);
    if (!tracks.length) throw new Error('NO_SONGS: 艺人暂无可播放歌曲');
    const songs = tracks.map(onlineTrackMetadata);
    await playbackActions.playList({
      songs,
      shuffle,
      options: { recentItem: { ...item, lastPlayed: Date.now(), songs } },
      context: { type: 'online_artist', name: item.title, id: `${provider}/${id}` },
    });
  } catch (error) {
    console.error('Failed to play recent online artist', error);
    toast.error(errorMessage(error, 'loadSongs'));
  }
}
