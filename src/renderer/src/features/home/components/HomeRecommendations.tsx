import { useTranslation } from 'react-i18next';
import { useHomeAccounts } from '@/features/home/useHomeAccounts';
import type { ReactNode } from 'react';
import toast from 'react-hot-toast';
import OnlineRecommendations from '@/features/online-music/OnlineRecommendations';
import type { PlayMode } from '@/features/online-music/OnlineRecommendations';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import {
  isPersonalizedActive,
  useOnlineMusicSettings,
} from '@/features/online-music/useOnlineMusicSettings';
import { PlatformMenu } from '@/features/search/SearchSourceSwitch';
import {
  onlineTrackMetadata,
  onlinePlaylistItem,
} from '@/features/online-music/onlineMusicService';
import { loadOnlinePlaylistTracks } from '@/features/online-music/onlinePlaylistCache';
import { clearRecommendationCache } from '@/features/online-music/onlineRecommendationCache';
import { openOnlinePlaylist } from '@/features/online-music/onlineNavigation';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';
import type { OnlinePlaylist } from '@/features/online-music/types';
import RefreshButton from '@/components/common/RefreshButton';
import PersonalHome from '@/features/home/components/PersonalHome';
import { errorMessage } from '@/utils/errorMessage';

/** Mount only the selected feed so the personal home never starts platform recommendations. */
export default function HomeRecommendations({
  recentShelf,
  recentGrid,
}: {
  recentShelf: ReactNode;
  recentGrid: ReactNode;
}) {
  const { t } = useTranslation();
  const enabled = useOnlineMusicSettings((state) => state.enabled);
  const personalized = useOnlineMusicSettings(isPersonalizedActive);
  const preferred = useOnlineMusicSettings((state) => state.provider);
  const { accounts, revision, setRevision } = useHomeAccounts(enabled && !personalized);
  const { playList, shufflePlay } = usePlaybackActions();
  if (personalized) return <PersonalHome recent={recentShelf} empty={recentGrid} />;
  const connected = (accounts ?? []).filter((account) => account.connected && !account.expired);
  const account = connected.find((item) => item.provider === preferred) ?? connected[0];
  if (!enabled || !account) return recentGrid;
  const provider = account.provider;
  const playPlaylist = async (playlist: OnlinePlaylist, mode: PlayMode) => {
    try {
      const tracks = await loadOnlinePlaylistTracks(provider, playlist).all;
      if (!tracks.length) {
        toast.error(t('online.noPlaylistSongs'));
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
        toast.success(t('menu.addedToQueue'));
      } else if (mode === 'shuffle') await shufflePlay({ songs, context, options });
      else await playList({ songs, startIndex: 0, context, options });
    } catch (reason) {
      toast.error(errorMessage(reason));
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
          <RefreshButton
            label={t('home.refreshRecommendations')}
            refreshing={refreshing}
            onClick={() => {
              refreshFailedOnlineCovers();
              clearRecommendationCache(`${provider}:${account.user_id}`);
              setRevision((value) => value + 1);
            }}
          />
          <PlatformMenu
            provider={provider}
            providers={connected.map((item) => item.provider)}
            label={t('home.service')}
          />
        </div>
      )}
      onOpenPlaylist={(playlist, card, tracks) => {
        const source = getCoverTransitionSource(card);
        openOnlinePlaylist(
          { provider, id: playlist.id, name: playlist.name, playlist, tracks },
          source?.images?.length ? source : undefined,
        );
      }}
      onPlayPlaylist={(playlist, mode) => void playPlaylist(playlist, mode)}
      afterHighlights={recentShelf}
    />
  );
}
