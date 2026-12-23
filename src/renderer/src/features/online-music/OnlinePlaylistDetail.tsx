import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useEffect, useMemo, useState } from 'react';
import { IoPlay, IoAdd } from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { toast } from 'react-hot-toast';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { circleButtonClassName } from '@/components/common/circleButton';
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
import RefreshButton from '@/components/common/RefreshButton';

const errorMessage = (error: unknown) =>
  typeof error === 'string' ? error : error instanceof Error ? error.message : '请求失败，请重试';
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
  const { provider, tracks: onlineTracks } = target;
  const personal = 'songs' in target ? target.songs : undefined;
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
        toast.error('歌单中暂无歌曲');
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
  useContentArtworkTheme(playlist?.cover, active);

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
        if (!disposed) setError(errorMessage(err));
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

  const context = {
    type: personal ? 'recommendation' : snapshot ? 'online-music' : 'online_playlist',
    name: playlist?.name ?? target.name,
    id: provider ? `${provider}/${target.id}` : target.id,
    ...(personal && playlist?.cover && { cover: playlist.cover }),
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
      if (!complete.length) throw new Error('歌单中暂无歌曲');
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
      <div className="absolute top-12 right-6 z-50 flex items-center gap-1">
        {searchOpen && (
          <span
            className="mr-2 whitespace-nowrap text-sm tabular-nums text-on-surface-variant"
            aria-live="polite"
          >
            {songs.length} 首歌曲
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
          placeholder="搜索歌单内..."
        />
        {!snapshot && (
          <RefreshButton
            circle
            label="刷新歌单"
            refreshing={loading || prefetching}
            onClick={refresh}
          />
        )}
      </div>

      <section className="page-content-inset pt-16">
        <div className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-stretch sm:gap-7">
          <SharedCover
            source={transitionSource}
            className="aspect-square w-52 self-center overflow-hidden rounded-cover-lg shadow-[0_10px_30px_rgba(0,0,0,0.18)] ring-1 ring-black/5 sm:w-60 sm:self-auto lg:w-65 dark:ring-white/10"
          >
            {provider ? (
              <OnlineMusicCover
                path={playlist?.cover ?? ''}
                provider={provider}
                playlistId={target.id}
                fallbackCover={tracks.find((track) => track.cover)?.cover ?? ''}
                thumbnail={768}
                className="size-full"
              />
            ) : (
              <CoverImage src={playlist?.cover} thumbnail={768} />
            )}
          </SharedCover>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-1 flex-col justify-center pb-6 text-center sm:text-left">
              <h1 className="wrap-break-word text-[22px] font-bold leading-tight text-on-surface">
                {playlist?.name ?? target.name}
              </h1>
              {playlist && (
                <p className="mt-1 text-xs text-on-surface-variant">
                  {snapshot
                    ? '为你推荐'
                    : playlist.owned === undefined
                      ? '在线歌单'
                      : playlist.owned
                        ? '自建歌单'
                        : '收藏歌单'}
                  {trackCount !== undefined && ` · ${trackCount} 首歌曲`}
                </p>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
              <button
                type="button"
                disabled={!available.length || playing || loading}
                aria-busy={playing}
                onClick={() => void play('play')}
                className="flex items-center gap-2 px-6 py-2.5 bg-primary base-theme:dark:bg-primary-container base-theme:dark:text-on-primary-container text-on-primary rounded-full hover:bg-primary/90 base-theme:dark:hover:bg-primary-container/80 transition-all font-medium shadow-xs hover:shadow-sm active:scale-95 disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none"
              >
                {playing ? <LoadingRing className="size-6" /> : <IoPlay className="text-2xl" />}
                播放
              </button>
              <button
                type="button"
                disabled={!available.length || playing || loading}
                onClick={() => void play('shuffle')}
                className="flex items-center gap-2 btn-blur text-primary base-theme:bg-secondary-container base-theme:text-on-secondary-container base-theme:hover:bg-secondary-container/80 px-6 py-2.5 rounded-full font-medium transition-all hover:bg-surface-container-highest disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none"
              >
                <ShuffleIcon className="text-xl" />
                随机播放
              </button>
              <CustomTooltip text={adding ? '正在读取歌单…' : '添加到播放列表'}>
                <button
                  type="button"
                  aria-label="添加到播放列表"
                  aria-busy={adding}
                  disabled={!playlist || adding || loading}
                  onClick={() => void addToLocal()}
                  className={`${circleButtonClassName} size-11 disabled:opacity-40 disabled:pointer-events-none`}
                >
                  <IoAdd className="text-xl" aria-hidden="true" />
                </button>
              </CustomTooltip>
            </div>
          </div>
        </div>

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
              重试
            </button>
          </div>
        )}
        {prefetching && (
          <p aria-live="polite" className="mb-3 text-xs text-on-surface-variant">
            {playing ? '正在准备完整播放列表…' : `已显示 ${tracks.length} 首，正在预取其余歌曲…`}
          </p>
        )}
        {loading && !error && (
          <p aria-live="polite" className="py-6 text-center text-sm text-on-surface-variant">
            <LoadingRing label="正在加载…" />
          </p>
        )}
        {!songs.length && !loading && !prefetching && !error && (
          <p className="py-12 text-center text-sm text-on-surface-variant">
            {query ? '歌单中没有匹配的歌曲' : '歌单中暂无歌曲'}
          </p>
        )}
        {songs.length > 0 && (
          <div className="pl-1.5">
            <SongListView
              songs={songs}
              context="other"
              enableDelete={false}
              disableSort
              showFavorites
              footerSpacerClassName="h-0"
              sortControl={{ value: { key: 'manual', order: 'asc' }, onChange: () => {} }}
              onPlay={(song, index, options, orderedSongs) => {
                if (song.path) void playTrack(index, orderedSongs, options);
              }}
            />
          </div>
        )}
      </section>
    </div>
  );
}
