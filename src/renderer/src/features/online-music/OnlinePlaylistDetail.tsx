import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useEffect, useMemo, useState } from 'react';
import { IoPlay, IoShuffle, IoAdd } from 'react-icons/io5';
import { toast } from 'react-hot-toast';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import CustomTooltip from '@/components/common/CustomTooltip';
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
import RefreshIcon from '@/components/common/RefreshIcon';

const errorMessage = (error: unknown) =>
  typeof error === 'string' ? error : error instanceof Error ? error.message : '请求失败，请重试';
/** A generated collection already carries its songs; a platform playlist is fetched. */
const playlistTracks = (
  provider: OnlinePlaylistTarget['provider'],
  playlist: OnlinePlaylist,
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

export default function OnlinePlaylistDetail({
  target,
  active,
  transitionSource,
}: {
  target: OnlinePlaylistTarget;
  active: boolean;
  transitionSource?: CoverTransitionSource;
}) {
  const { provider, tracks: snapshot } = target;
  const [playlist, setPlaylist] = useState<OnlinePlaylist | null>(target.playlist ?? null);
  const [tracks, setTracks] = useState<OnlineTrack[]>([]);
  const [loading, setLoading] = useState(true);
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
      const all = await playlistTracks(provider, playlist, snapshot).all;
      if (!all.length) {
        toast.error('歌单中暂无歌曲');
        return;
      }
      useAddToPlaylistStore.getState().open(all.map(onlineTrackMetadata), { fromPlaylist: true });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdding(false);
    }
  };
  const { playSong, playList, shufflePlay } = usePlaybackActions();
  useContentArtworkTheme(playlist?.cover, active);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const resolved =
          playlist ?? (await findOnlinePlaylist(provider, target.id, () => !disposed));
        if (disposed) return;
        if (!resolved) throw new Error('未找到该歌单，请刷新平台歌单后重试');
        if (!playlist) setPlaylist(resolved);
        const entry = playlistTracks(provider, resolved, snapshot, reload > 0);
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
  }, [provider, target.id, playlist, snapshot, reload]);

  const songs = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase();
    return tracks
      .filter(
        (track) =>
          !keyword ||
          `${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(keyword),
      )
      .map(onlineTrackMetadata);
  }, [tracks, query]);

  // Recommendation cards may omit the total. Once loaded, the actual track list is authoritative.
  const trackCount = error
    ? undefined
    : loading
      ? snapshot?.length || playlist?.count || undefined
      : prefetching
        ? Math.max(playlist?.count ?? 0, tracks.length)
        : tracks.length;

  const refresh = () => {
    refreshFailedOnlineCovers();
    useSelectionStore.getState().clearSelection();
    setError('');
    setLoading(true);
    setTracks([]);
    setReload((value) => value + 1);
  };

  const play = async (
    index: number,
    queue: SongMetadata[],
    options?: { restartIfCurrent?: boolean },
    /** The header buttons play the whole playlist, which is what recent playback records. */
    whole?: 'play' | 'shuffle',
  ) => {
    if (!playlist || playing) return;
    setPlaying(true);
    try {
      const complete = await playlistTracks(provider, playlist, snapshot).all;
      if (!complete.length) throw new Error('歌单中暂无歌曲');
      const context = {
        type: 'online_playlist',
        name: playlist.name,
        id: `${provider}/${playlist.id}`,
      };
      const recentItem =
        whole && !snapshot
          ? onlinePlaylistItem(provider, { ...playlist, count: complete.length })
          : undefined;
      if (whole === 'shuffle') {
        await shufflePlay({
          songs: complete.map(onlineTrackMetadata),
          options: { restartIfCurrent: true, recentItem },
          context,
        });
        return;
      }
      const selection = playlistQueueFromSelection(queue, index, complete);
      // Like local playlists: the play button turns shuffle off, a track click keeps it.
      if (whole === 'play') {
        await playList({
          songs: selection.songs,
          startIndex: selection.startIndex,
          options: { restartIfCurrent: true, recentItem },
          context,
        });
        return;
      }
      await playSong({
        song: selection.songs[selection.startIndex],
        playlist: selection.songs,
        index: selection.startIndex,
        options: { restartIfCurrent: true, ...options },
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
          <CustomTooltip text="刷新" placement="bottom">
            <button
              type="button"
              aria-label="刷新歌单"
              disabled={loading || prefetching}
              onClick={refresh}
              className="flex size-8 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-menu-hover hover:text-on-surface disabled:pointer-events-none disabled:opacity-40"
            >
              <RefreshIcon spinning={loading} className="text-[18px]" />
            </button>
          </CustomTooltip>
        )}
      </div>

      <section className="page-content-inset pt-16">
        <div className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-stretch sm:gap-7">
          <SharedCover
            source={transitionSource}
            className="aspect-square w-52 self-center overflow-hidden rounded-lg shadow-[0_10px_30px_rgba(0,0,0,0.18)] ring-1 ring-black/5 sm:w-60 sm:self-auto lg:w-65 dark:ring-white/10"
          >
            <OnlineMusicCover
              path={playlist?.cover ?? ''}
              provider={provider}
              playlistId={target.id}
              className="size-full"
            />
          </SharedCover>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-1 flex-col justify-center pb-6 text-center sm:text-left">
              <h1 className="wrap-break-word text-[22px] font-bold leading-tight text-on-surface">
                {playlist?.name ?? target.name}
              </h1>
              {playlist && (
                <p className="mt-1 text-xs text-on-surface-variant">
                  {snapshot ? '为你推荐' : playlist.owned ? '自建歌单' : '收藏歌单'}
                  {trackCount !== undefined && ` · ${trackCount} 首歌曲`}
                </p>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
              <button
                type="button"
                disabled={!tracks.length || playing || loading}
                onClick={() => void play(0, tracks.map(onlineTrackMetadata), undefined, 'play')}
                className="flex items-center gap-2 px-6 py-2.5 bg-primary base-theme:dark:bg-primary-container base-theme:dark:text-on-primary-container text-on-primary rounded-full hover:bg-primary/90 base-theme:dark:hover:bg-on-primary transition-all font-medium shadow-xs hover:shadow-sm active:scale-95 disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none"
              >
                <IoPlay className="text-2xl" />
                {playing ? '正在加载…' : '播放'}
              </button>
              <button
                type="button"
                disabled={!tracks.length || playing || loading}
                onClick={() => void play(0, [], undefined, 'shuffle')}
                className="flex items-center gap-2 btn-blur text-primary base-theme:bg-secondary-container base-theme:text-on-secondary-container base-theme:hover:bg-secondary-container/80 px-6 py-2.5 rounded-full font-medium transition-all hover:bg-surface-container-highest disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none"
              >
                <IoShuffle className="text-xl" />
                随机播放
              </button>
              <CustomTooltip text={adding ? '正在读取歌单…' : '添加到播放列表'}>
                <button
                  type="button"
                  aria-label="添加到播放列表"
                  aria-busy={adding}
                  disabled={!playlist || adding || loading}
                  onClick={() => void addToLocal()}
                  className="flex size-11 items-center justify-center btn-blur text-primary rounded-full disabled:opacity-40 disabled:pointer-events-none"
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
            正在加载…
          </p>
        )}
        {!songs.length && !loading && !prefetching && !error && (
          <p className="py-12 text-center text-sm text-on-surface-variant">
            {query ? '歌单中没有匹配的歌曲' : '歌单中暂无歌曲'}
          </p>
        )}
        {songs.length > 0 && (
          <SongListView
            songs={songs}
            context="other"
            enableDelete={false}
            disableSort
            showFavorites
            footerSpacerClassName="h-0"
            sortControl={{ value: { key: 'manual', order: 'asc' }, onChange: () => {} }}
            onPlay={(song, index, options, orderedSongs) => {
              if (song.path) void play(index, orderedSongs, options);
            }}
          />
        )}
      </section>
    </div>
  );
}
