import { useTranslation } from 'react-i18next';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useEffect, useMemo, useState } from 'react';
import { IoAdd } from 'react-icons/io5';
import { toast } from 'react-hot-toast';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { circleButtonClassName } from '@/components/common/circleButton';
import DetailHeader, {
  detailCoverClassName,
  detailToolbarClearance,
} from '@/components/common/DetailHeader';
import CustomTooltip from '@/components/common/CustomTooltip';
import LoadingRing from '@/components/common/LoadingRing';
import CoverImage from '@/components/common/CoverImage';
import SharedCover from '@/components/common/SharedCover';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import SongListView from '@/features/library/components/SongListView';
import PlaylistSearchControl from '@/features/playlists/detail/PlaylistSearchControl';
import OnlineMusicCover from '@/features/online-music/OnlineMusicCover';
import {
  findOnlinePlaylist,
  onlinePlaylistItem,
  onlineTrackMetadata,
  playlistQueueFromSelection,
} from '@/features/online-music/onlineMusicService';
import { loadOnlinePlaylistTracks } from '@/features/online-music/onlinePlaylistCache';
import type { OnlinePlaylistTarget } from '@/features/online-music/onlineNavigation';
import type { OnlinePlaylist, OnlineTrack } from '@/features/online-music/types';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useContentArtworkTheme } from '@/hooks/useContentArtworkTheme';
import { useSelectionStore } from '@/store/useSelectionStore';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';
import type { SongMetadata } from '@/types';
import { sourceTitle, type Recommendation } from '@/utils/recommendation';
import { savedCoverArt } from '@/features/home/personalCoverArt';
import RefreshButton from '@/components/common/RefreshButton';
import { errorMessage } from '@/utils/errorMessage';

/** A generated collection already carries its songs; a platform playlist is fetched. */
const playlistTracks = (
  provider: OnlinePlaylistTarget['provider'],
  playlist: Pick<OnlinePlaylist, 'id' | 'count'>,
  snapshot: OnlineTrack[] | undefined,
  refresh = false,
) =>
  snapshot
    ? {
        tracks: snapshot,
        complete: true,
        first: Promise.resolve({ items: snapshot, has_more: false }),
        all: Promise.resolve(snapshot),
      }
    : loadOnlinePlaylistTracks(provider, playlist, refresh);

export interface PersonalPlaylistTarget {
  id: string;
  name: string;
  recommendation?: Recommendation;
  songs: SongMetadata[];
  playlist: OnlinePlaylist;
  provider?: never;
  tracks?: never;
}

export default function OnlinePlaylistDetail({
  target,
  active,
  transitionSource,
}: {
  target: OnlinePlaylistTarget | PersonalPlaylistTarget;
  active: boolean;
  transitionSource?: CoverTransitionSource;
}) {
  const { t } = useTranslation();
  const { provider, tracks: onlineTracks } = target;
  const personal = 'songs' in target ? target.songs : undefined;
  const recommendation: Recommendation | undefined =
    'songs' in target
      ? target.recommendation
      : target.id === 'card-daily'
        ? { kind: 'dailySongs' }
        : undefined;
  const snapshot = personal ?? onlineTracks;
  const [playlist, setPlaylist] = useState(target.playlist ?? null);
  const [tracks, setTracks] = useState<OnlineTrack[]>(onlineTracks ?? []);
  const [loading, setLoading] = useState(!snapshot);
  const [prefetching, setPrefetching] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [suppressTooltip, setSuppressTooltip] = useState(false);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const addToLocal = async () => {
    if (!playlist || adding) return;
    setAdding(true);
    try {
      const all = provider
        ? (await playlistTracks(provider, playlist, onlineTracks).all).map(onlineTrackMetadata)
        : target.songs;
      if (!all.length) {
        toast.error(t('online.noPlaylistSongs'));
        return;
      }
      useAddToPlaylistStore.getState().open(all, { fromPlaylist: true });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdding(false);
    }
  };
  const { playSong, playList, shufflePlay } = usePlaybackActions();
  const cover = savedCoverArt(playlist?.cover, recommendation);
  useContentArtworkTheme(cover, active);

  useEffect(() => {
    if (!provider) return;
    let disposed = false;
    void (async () => {
      try {
        const resolved =
          playlist ?? (await findOnlinePlaylist(provider, target.id, () => !disposed));
        if (disposed) return;
        if (!resolved) throw new Error('未找到该歌单，请刷新平台歌单后重试');
        if (!playlist) setPlaylist(resolved);
        const entry = playlistTracks(provider, resolved, onlineTracks, reload > 0);
        const first = entry.complete ? entry.tracks : (await entry.first).items;
        if (disposed) return;
        setTracks(first);
        setLoading(false);
        setPrefetching(!entry.complete);
        const all = await entry.all;
        if (!disposed) setTracks(all);
      } catch (err) {
        if (!disposed) setError(errorMessage(err, 'loadPlaylist'));
      } finally {
        if (!disposed) {
          setLoading(false);
          setPrefetching(false);
        }
      }
    })();
    return () => {
      disposed = true;
    };
  }, [provider, target.id, playlist, onlineTracks, reload]);

  const available = useMemo(() => personal ?? tracks.map(onlineTrackMetadata), [personal, tracks]);
  const songs = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase();
    return available.filter(
      (track) =>
        !keyword ||
        `${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(keyword),
    );
  }, [available, query]);

  // Recommendation cards may omit the total. Once loaded, the actual track list is authoritative.
  const trackCount = error
    ? undefined
    : loading
      ? snapshot?.length || playlist?.count || undefined
      : prefetching
        ? Math.max(playlist?.count ?? 0, tracks.length)
        : available.length;

  const refresh = () => {
    refreshFailedOnlineCovers();
    useSelectionStore.getState().clearSelection();
    setError('');
    setLoading(true);
    setTracks([]);
    setReload((value) => value + 1);
  };

  const name = sourceTitle(recommendation, playlist?.name ?? target.name);
  const context = {
    type: personal ? 'recommendation' : snapshot ? 'online-music' : 'online_playlist',
    name,
    ...(recommendation && { recommendation }),
    id: provider ? `${provider}/${target.id}` : target.id,
    ...(personal && cover && { cover }),
  };
  const playTrack = async (
    index: number,
    queue: SongMetadata[],
    options?: { restartIfCurrent?: boolean },
  ) => {
    if (!playlist || playing) return;
    try {
      const selection = playlistQueueFromSelection(queue, index, available);
      await playSong({
        song: selection.songs[selection.startIndex],
        playlist: selection.songs,
        index: selection.startIndex,
        options: { restartIfCurrent: true, ...options },
        context,
        ...(provider &&
          !snapshot &&
          (prefetching || error) && {
            loadQueue: async () =>
              (await loadOnlinePlaylistTracks(provider, playlist).all).map(onlineTrackMetadata),
          }),
      });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const play = async (mode: 'play' | 'shuffle') => {
    if (!playlist || playing) return;
    setPlaying(true);
    try {
      const complete = provider
        ? (await playlistTracks(provider, playlist, onlineTracks).all).map(onlineTrackMetadata)
        : target.songs;
      if (!complete.length) throw new Error('NO_SONGS: 歌单中暂无歌曲');
      await (mode === 'shuffle' ? shufflePlay : playList)({
        songs: complete,
        options: {
          recentItem:
            !provider || snapshot
              ? undefined
              : onlinePlaylistItem(provider, { ...playlist, count: complete.length }),
        },
        context,
      });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPlaying(false);
    }
  };

  return (
    <div className="relative min-h-full w-full">
      <DetailScrollHeader />
      <div className="absolute top-12 right-10 z-50 flex items-center gap-1">
        {searchOpen && (
          <span
            className="mr-2 whitespace-nowrap text-sm tabular-nums text-on-surface-variant"
            aria-live="polite"
          >
            {t('common.songCount', { count: songs.length })}
          </span>
        )}
        <PlaylistSearchControl
          circle
          isSearchOpen={searchOpen}
          setIsSearchOpen={setSearchOpen}
          searchQuery={query}
          setSearchQuery={(value) => {
            setQuery(value);
            useSelectionStore.getState().clearSelection();
          }}
          suppressTooltip={suppressTooltip}
          setSuppressTooltip={setSuppressTooltip}
          placeholder={t('online.searchIn')}
        />
        {!snapshot && (
          <RefreshButton
            circle
            label={t('online.refreshPlaylist')}
            refreshing={loading || prefetching}
            onClick={refresh}
          />
        )}
      </div>

      <section className="page-content-inset">
        <DetailHeader
          className={detailToolbarClearance}
          title={name}
          cover={
            <SharedCover source={transitionSource} className={detailCoverClassName}>
              {provider ? (
                <OnlineMusicCover
                  path={cover ?? ''}
                  provider={provider}
                  playlistId={target.id}
                  fallbackCover={tracks.find((track) => track.cover)?.cover ?? ''}
                  thumbnail={768}
                  className="size-full"
                />
              ) : (
                <CoverImage src={cover} thumbnail={768} />
              )}
            </SharedCover>
          }
          metadata={
            playlist && (
              <span>
                {snapshot
                  ? t('online.forYou')
                  : playlist.owned === undefined
                    ? t('online.onlinePlaylist')
                    : playlist.owned
                      ? t('online.myPlaylist')
                      : t('online.subscribedPlaylist')}
                {trackCount !== undefined && ` · ${t('common.songCount', { count: trackCount })}`}
              </span>
            )
          }
          playing={playing}
          disabled={!available.length || loading}
          onPlay={() => void play('play')}
          onShuffle={() => void play('shuffle')}
          actions={
            <CustomTooltip text={adding ? t('online.readingPlaylist') : t('playlists.addTo')}>
              <button
                type="button"
                aria-label={t('playlists.addTo')}
                aria-busy={adding}
                disabled={!playlist || adding || loading}
                onClick={() => void addToLocal()}
                className={`${circleButtonClassName} size-9 disabled:opacity-40 disabled:pointer-events-none`}
              >
                <IoAdd className="text-xl" aria-hidden="true" />
              </button>
            </CustomTooltip>
          }
        />

        {error && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-3 rounded-2xl bg-error-container/80 px-4 py-3 text-xs text-on-error-container"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={refresh}
              className="shrink-0 font-semibold underline hover:opacity-80"
            >
              {t('common.retry')}
            </button>
          </div>
        )}
        {prefetching && (
          <p aria-live="polite" className="mb-3 text-xs text-on-surface-variant">
            {playing ? t('online.preparing') : t('online.prefetching', { count: tracks.length })}
          </p>
        )}
        {loading && !error && (
          <p aria-live="polite" className="py-6 text-center text-sm text-on-surface-variant">
            <LoadingRing label={t('online.loading')} />
          </p>
        )}
        {!songs.length && !loading && !prefetching && !error && (
          <p className="py-12 text-center text-sm text-on-surface-variant">
            {query ? t('online.noMatchingSongs') : t('online.noPlaylistSongs')}
          </p>
        )}
        {songs.length > 0 && (
          <SongListView
            songs={songs}
            context="other"
            enableDelete={false}
            disableSort
            footerSpacerClassName="h-0"
            sortControl={{ value: { key: 'manual', order: 'asc' }, onChange: () => {} }}
            onPlay={(song, index, options, orderedSongs) => {
              if (song.path) void playTrack(index, orderedSongs, options);
            }}
          />
        )}
      </section>
    </div>
  );
}
