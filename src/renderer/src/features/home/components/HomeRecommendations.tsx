import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import toast from 'react-hot-toast';
import OnlineRecommendations from '@/features/online-music/OnlineRecommendations';
import type { PlayMode } from '@/features/online-music/OnlineRecommendations';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { PlatformMenu } from '@/features/search/SearchSourceSwitch';
import {
  onlineMusicService,
  onlineTrackMetadata,
  onlinePlaylistItem,
} from '@/features/online-music/onlineMusicService';
import { loadOnlinePlaylistTracks } from '@/features/online-music/onlinePlaylistCache';
import { clearRecommendationCache } from '@/features/online-music/onlineRecommendationCache';
import { openOnlinePlaylist } from '@/features/online-music/onlineNavigation';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { listenDesktopEvent } from '@/services/eventService';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';
import type { OnlineAccount, OnlinePlaylist } from '@/features/online-music/types';
import RefreshIcon from '@/components/common/RefreshIcon';

/**
 * Online recommendations for the home page. Recent history sits inside them as a shelf under the
 * highlights; without online music the plain recent grid takes the whole page as before.
 */
export default function HomeRecommendations({
  recentShelf,
  recentGrid,
}: {
  recentShelf: ReactNode;
  recentGrid: ReactNode;
}) {
  const enabled = useOnlineMusicSettings((state) => state.enabled);
  const preferred = useOnlineMusicSettings((state) => state.provider);
  const [accounts, setAccounts] = useState<OnlineAccount[]>([]);
  const [revision, setRevision] = useState(0);
  const { playList, shufflePlay } = usePlaybackActions();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let request = 0;
    const load = (refresh = false) => {
      const id = ++request;
      void onlineMusicService
        .accounts()
        .then((items) => {
          if (active && id === request) {
            if (refresh) clearRecommendationCache();
            setAccounts(items);
            if (refresh) setRevision((value) => value + 1);
          }
        })
        .catch(console.error);
    };
    load();
    const listener = listenDesktopEvent('online-music:account-changed', () => {
      if (!active) return;
      load(true);
    });
    return () => {
      active = false;
      void listener.then((stop) => stop()).catch(console.error);
    };
  }, [enabled]);
  const connected = accounts.filter((account) => account.connected && !account.expired);
  const account = connected.find((item) => item.provider === preferred) ?? connected[0];
  if (!enabled || !account) return recentGrid;
  const provider = account.provider;
  const playPlaylist = async (playlist: OnlinePlaylist, mode: PlayMode) => {
    try {
      const tracks = await loadOnlinePlaylistTracks(provider, playlist).all;
      if (!tracks.length) {
        toast.error('歌单中暂无歌曲');
        return;
      }
      const songs = tracks.map(onlineTrackMetadata);
      const context = {
        type: 'online_playlist',
        name: playlist.name,
        id: `${provider}/${playlist.id}`,
      };
      const options = {
        restartIfCurrent: true,
        recentItem: onlinePlaylistItem(provider, { ...playlist, count: tracks.length }),
      };
      if (mode === 'add') useAddToPlaylistStore.getState().open(songs, { fromPlaylist: true });
      else if (mode === 'queue') {
        useLibraryStore.getState().addMultipleToNext(songs, true, context);
        toast.success('已加入播放队列');
      } else if (mode === 'shuffle') await shufflePlay({ songs, context, options });
      else await playList({ songs, startIndex: 0, context, options });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return (
    <OnlineRecommendations
      key={`${provider}:${account.user_id}`}
      provider={provider}
      accountId={account.user_id}
      revision={revision}
      headerActions={(refreshing) => (
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={refreshing ? '正在刷新推荐' : '刷新推荐'}
            title={refreshing ? '正在刷新推荐' : '刷新推荐'}
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={() => {
              refreshFailedOnlineCovers();
              clearRecommendationCache(`${provider}:${account.user_id}`);
              setRevision((value) => value + 1);
            }}
            className="grid size-8 place-items-center rounded-full text-on-surface-variant enabled:hover:bg-menu-hover disabled:cursor-default"
          >
            <RefreshIcon spinning={refreshing} />
          </button>
          <PlatformMenu
            provider={provider}
            providers={connected.map((item) => item.provider)}
            label="推荐音乐平台"
          />
        </div>
      )}
      onOpenPlaylist={(playlist, card, tracks) =>
        openOnlinePlaylist(
          { provider, id: playlist.id, name: playlist.name, playlist, tracks },
          getCoverTransitionSource(card),
        )
      }
      onPlayPlaylist={(playlist, mode) => void playPlaylist(playlist, mode)}
      afterHighlights={recentShelf}
    />
  );
}
