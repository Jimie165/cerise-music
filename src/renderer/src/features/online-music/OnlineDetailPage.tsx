import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { IoPlay } from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { toast } from 'react-hot-toast';
import clsx from 'clsx';
import { playButtonColors } from '@/components/common/circleButton';
import InfoDialog from '@/components/common/InfoDialog';
import '@/features/online-music/OnlineDetailPage.css';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import LoadingRing from '@/components/common/LoadingRing';
import SongListView from '@/features/library/components/SongListView';
import AlbumDetailHeader from '@/features/library/components/AlbumDetailHeader';
import { usePlaybackActions, type PlayOptions } from '@/hooks/playback/usePlaybackActions';
import { useContentArtworkTheme } from '@/hooks/useContentArtworkTheme';
import { useNavigationStore } from '@/store/useNavigationStore';
import { sortAlbumSongs } from '@/utils/songSort';
import { artistRecentItem } from '@/utils/recentCollections';
import type {
  OnlineAlbum,
  OnlineAlbumDetail,
  OnlineArtistDetail,
} from '@/features/online-music/types';
import {
  fetchAllArtistSongs,
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import {
  openOnlineAlbum,
  openOnlineArtistCollection,
  type OnlineDetailPreview,
} from '@/features/online-music/onlineNavigation';
import {
  mergeById,
  onlineDetailSnapshot,
  retainEqual,
  saveOnlineDetailSnapshot,
} from '@/features/online-music/onlineDetailCache';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import OnlineArtistHeader from '@/features/online-music/OnlineArtistHeader';

import SectionTitleButton from '@/components/common/SectionTitleButton';
import OnlineAlbumCard, { OnlineAlbumCover } from '@/features/online-music/OnlineAlbumCard';
import SongShelf from '@/components/common/SongShelf';
import MoreByArtistShelf, { MORE_BY_ARTIST_LIMIT } from '@/components/common/MoreByArtistShelf';
import OnlineSongCollection, {
  OnlineCollectionHeader,
} from '@/features/online-music/OnlineSongCollection';

const actionClass = 'online-detail-play';
const message = (error: unknown) =>
  typeof error === 'string' ? error : error instanceof Error ? error.message : '加载失败，请重试';
function onlineReleaseDate(value: string) {
  if (!/^\d{11,}$/.test(value)) return value;
  const date = new Date(Number(value));
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN');
}

export default function OnlineDetailPage({
  kind,
  target,
  active,
  section,
  initialArtist,
  transitionSource,
  playVideo,
}: {
  kind: 'album' | 'artist';
  target: OnlineDetailPreview;
  active: boolean;
  section?: 'songs' | 'albums';
  initialArtist?: OnlineArtistDetail;
  transitionSource?: CoverTransitionSource;
  playVideo: boolean;
}) {
  const artistSnapshot = kind === 'artist' && section === 'songs' ? initialArtist : undefined;
  const cacheKey = `${target.provider}/${kind}/${target.id}/${section ?? ''}`;
  // A page shown before opens with its last content, which the requests below then refresh.
  const [cached] = useState(() => onlineDetailSnapshot(cacheKey));
  const [album, setAlbum] = useState<OnlineAlbumDetail | null>(cached?.album ?? null);
  const [artist, setArtist] = useState<OnlineArtistDetail | null>(() =>
    artistSnapshot && cached?.artist
      ? { ...artistSnapshot, songs: mergeById(artistSnapshot.songs, cached.artist.songs) }
      : (artistSnapshot ?? cached?.artist ?? null),
  );
  const [albums, setAlbums] = useState<OnlineAlbum[]>(cached?.albums ?? []);
  const [page, setPage] = useState(1);
  const [albumPagination, setAlbumPagination] = useState(
    cached?.albumPagination ?? { page: 0, has_more: false },
  );
  const more = albumPagination.has_more;
  const albumsCached = !!cached?.albumPagination.page;
  const [loading, setLoading] = useState(!artistSnapshot && !cached);
  const [error, setError] = useState('');
  const [albumsError, setAlbumsError] = useState('');
  const [loadingAlbums, setLoadingAlbums] = useState(
    kind === 'artist' && section !== 'songs' && !albumsCached,
  );
  const albumEndRef = useRef<HTMLDivElement>(null);
  const [songPage, setSongPage] = useState(1);
  const [songPagination, setSongPagination] = useState(
    cached?.songPagination ?? { page: 1, has_more: artistSnapshot?.songs_has_more ?? false },
  );
  const [loadingSongs, setLoadingSongs] = useState(false);
  const [playingArtist, setPlayingArtist] = useState(false);
  const [songsError, setSongsError] = useState('');
  const [songRetry, setSongRetry] = useState(0);
  const songRequestPending = useRef(false);
  const [retry, setRetry] = useState(0);
  const [latestTrackCount, setLatestTrackCount] = useState(cached?.latestTrackCount ?? null);
  const [bioOpen, setBioOpen] = useState(false);
  const [moreByArtist, setMoreByArtist] = useState(cached?.moreByArtist ?? null);
  const { playSong, playList, shufflePlay } = usePlaybackActions();
  const metadata = useMemo(
    () =>
      album
        ? sortAlbumSongs(album.tracks.map(onlineTrackMetadata))
        : (artist?.songs ?? []).map(onlineTrackMetadata),
    [album, artist],
  );
  const cover = album?.album.cover || target.cover;
  const [videoColor, setVideoColor] = useState<number | null>(null);
  // The page palette follows the header photo, or the bottom of a full-bleed motion cover.
  useContentArtworkTheme(
    kind === 'album' ? cover : artist?.banner || artist?.cover,
    active,
    videoColor,
  );

  useEffect(() => {
    if (!album && !artist) return;
    saveOnlineDetailSnapshot(cacheKey, {
      album,
      artist,
      albums,
      albumPagination,
      songPagination,
      latestTrackCount,
      moreByArtist,
    });
  }, [
    cacheKey,
    album,
    artist,
    albums,
    albumPagination,
    songPagination,
    latestTrackCount,
    moreByArtist,
  ]);

  useEffect(() => {
    if (artistSnapshot && retry === 0) return;
    let disposed = false;
    const load = async () => {
      try {
        if (kind === 'album') {
          const result = await onlineMusicService.album(target.provider, target.id);
          if (!disposed) setAlbum((previous) => retainEqual(previous, result));
        } else {
          const result = await onlineMusicService.artist(target.provider, target.id);
          if (!disposed) {
            // The ranking may already hold later pages; the overview only has the first.
            setArtist((previous) =>
              retainEqual(
                previous,
                section === 'songs' && previous
                  ? { ...result, songs: mergeById(result.songs, previous.songs) }
                  : result,
              ),
            );
            setSongPagination((previous) =>
              previous.page > 1 ? previous : { page: 1, has_more: result.songs_has_more },
            );
          }
        }
      } catch (error) {
        if (disposed) return;
        if (cached) console.warn('Failed to refresh online detail', error);
        else setError(message(error));
      } finally {
        if (!disposed) setLoading(false);
      }
    };
    void load();
    return () => {
      disposed = true;
    };
  }, [kind, section, target.provider, target.id, retry, artistSnapshot, cached]);

  useEffect(() => {
    if (kind !== 'artist' || section === 'songs') return;
    let disposed = false;
    void onlineMusicService
      .artistAlbums(target.provider, target.id, page)
      .then((result) => {
        if (disposed) return;
        setAlbums((previous) => {
          if (page > 1) return mergeById(previous, result.items);
          return retainEqual(previous, section ? mergeById(result.items, previous) : result.items);
        });
        setAlbumPagination((previous) =>
          previous.page > page
            ? previous
            : { page, has_more: result.has_more && result.items.length > 0 },
        );
      })
      .catch((error) => {
        if (disposed) return;
        if (albumsCached && page === 1) console.warn('Failed to refresh artist albums', error);
        else setAlbumsError(message(error));
      })
      .finally(() => {
        if (!disposed) setLoadingAlbums(false);
      });
    return () => {
      disposed = true;
    };
  }, [kind, target.provider, target.id, page, retry, section, albumsCached]);

  useEffect(() => {
    if (kind !== 'artist' || section !== 'songs' || songPage === 1) return;
    let disposed = false;
    void onlineMusicService
      .artistSongs(target.provider, target.id, songPage)
      .then((result) => {
        if (disposed) return;
        setArtist((previous) =>
          previous ? { ...previous, songs: mergeById(previous.songs, result.items) } : previous,
        );
        setSongPagination({ page: songPage, has_more: result.has_more });
      })
      .catch((error) => {
        if (!disposed) setSongsError(message(error));
      })
      .finally(() => {
        if (!disposed) {
          songRequestPending.current = false;
          setLoadingSongs(false);
        }
      });
    return () => {
      disposed = true;
    };
  }, [kind, section, target.provider, target.id, songPage, songRetry]);

  useEffect(() => {
    const sentinel = albumEndRef.current;
    if (
      !active ||
      loading ||
      section !== 'albums' ||
      !more ||
      loadingAlbums ||
      albumsError ||
      !sentinel
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setLoadingAlbums(true);
        setPage(albumPagination.page + 1);
      },
      { root: sentinel.closest('[data-scroll-viewport]'), rootMargin: '0px 0px 240px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [active, loading, section, more, albumPagination.page, loadingAlbums, albumsError]);

  const loadMoreSongs = () => {
    if (
      !active ||
      loading ||
      !songPagination.has_more ||
      loadingSongs ||
      songsError ||
      songRequestPending.current
    )
      return;
    songRequestPending.current = true;
    setLoadingSongs(true);
    setSongPage(songPagination.page + 1);
  };

  const context = {
    type: `online_${kind}`,
    name: album?.album.name ?? artist?.name ?? target.name,
    id: `${target.provider}/${target.id}`,
  };
  const playArtistTrack = (index: number, options?: PlayOptions) => {
    const song = metadata[index];
    if (!artist || !song || playingArtist) return;
    void playSong({
      song,
      index,
      playlist: metadata,
      options: { restartIfCurrent: true, ...options },
      context,
      ...(songPagination.has_more && {
        loadQueue: async (isCurrent) => {
          const tracks = await fetchAllArtistSongs(
            target.provider,
            target.id,
            { items: artist.songs, ...songPagination },
            isCurrent,
          );
          return tracks.map(onlineTrackMetadata);
        },
      }),
    }).catch((error) => toast.error(message(error)));
  };
  const playArtist = async () => {
    if (!artist || playingArtist) return;
    const { activeOverlay } = useNavigationStore.getState();
    const isCurrent = () => useNavigationStore.getState().activeOverlay === activeOverlay;
    setPlayingArtist(true);
    const notification = songPagination.has_more
      ? toast.loading('正在读取艺人全部歌曲…')
      : undefined;
    try {
      const tracks = await fetchAllArtistSongs(
        target.provider,
        target.id,
        { items: artist.songs, ...songPagination },
        isCurrent,
      );
      if (!isCurrent()) return;
      const songs = tracks.map(onlineTrackMetadata);
      if (!songs.length) throw new Error('艺人暂无可播放歌曲');
      await playList({
        songs,
        context,
        options: { recentItem: artistRecentItem(artist.name, songs, artist.cover, target) },
      });
    } catch (error) {
      if (isCurrent()) toast.error(message(error));
    } finally {
      if (notification) toast.dismiss(notification);
      setPlayingArtist(false);
    }
  };
  const playAlbum = (shuffle = false) => {
    void (shuffle ? shufflePlay : playList)({
      songs: metadata,
      context,
    }).catch((error) => toast.error(message(error)));
  };
  const albumCard = (item: OnlineAlbum) => (
    <OnlineAlbumCard key={item.id} album={item} provider={target.provider} />
  );
  const year = (value: string) => onlineReleaseDate(value).slice(0, 4);
  const topSongs = metadata.slice(0, 24);
  const latest = albums[0];
  const overviewAlbums = albums.slice(0, 10);
  const hasMoreAlbums = albums.length > 10 || more;
  const latestCount =
    latest?.count > 0
      ? latest.count
      : latestTrackCount?.id === latest?.id
        ? latestTrackCount?.count
        : undefined;

  useEffect(() => {
    if (kind !== 'artist' || section || !latest || latest.count > 0) return;
    let disposed = false;
    void onlineMusicService
      .album(target.provider, latest.id)
      .then((detail) => {
        if (!disposed) setLatestTrackCount({ id: latest.id, count: detail.tracks.length });
      })
      .catch((error) => console.warn('Failed to read latest album track count', error));
    return () => {
      disposed = true;
    };
  }, [kind, section, target.provider, latest]);

  const albumArtist = album?.album.artists.find((item) => item.id);
  useEffect(() => {
    if (!album || !albumArtist) return;
    const albumId = album.album.id;
    let disposed = false;
    void onlineMusicService
      .artistAlbums(target.provider, albumArtist.id, 1)
      .then((result) => {
        if (disposed) return;
        const items = result.items.filter((item) => item.id !== albumId);
        setMoreByArtist({
          albumId,
          items: items.slice(0, MORE_BY_ARTIST_LIMIT),
          more: result.has_more || items.length > MORE_BY_ARTIST_LIMIT,
        });
      })
      .catch((error) => console.warn('Failed to load more albums by artist', error));
    return () => {
      disposed = true;
    };
  }, [album, albumArtist, target.provider]);

  return (
    <div className="online-detail">
      <DetailScrollHeader />
      <main
        className={clsx(
          `online-detail-content online-detail-${kind}`,
          section === 'albums' && 'even-inset',
        )}
      >
        {kind === 'album' && (
          <AlbumDetailHeader
            name={album?.album.name ?? target.name}
            artist={
              album ? (
                <OnlineArtistLinks artists={album.album.artists} provider={target.provider} />
              ) : (
                target.artist
              )
            }
            cover={cover}
            coverPreview={target.coverPreview}
            song={metadata[0]}
            transitionSource={transitionSource}
            playVideo={playVideo}
            onBackdropColor={setVideoColor}
            metadata={
              <>
                <span>
                  {album?.album.genre ||
                    album?.album.language ||
                    (album?.album.kind && !/^\d+$/.test(album.album.kind)
                      ? album.album.kind
                      : '专辑')}
                </span>
                {album &&
                  [year(album.album.release_date)].filter(Boolean).map((value) => (
                    <Fragment key={value}>
                      <span>·</span>
                      <span>{value}年</span>
                    </Fragment>
                  ))}
              </>
            }
            actions={
              <>
                <button
                  type="button"
                  className={`${playButtonColors} flex items-center justify-center gap-1.5 h-9 min-w-29 px-5 rounded-full text-[14px] font-semibold disabled:opacity-40 transition-all active:scale-97`}
                  disabled={!metadata.length}
                  onClick={() => playAlbum()}
                >
                  <IoPlay className="text-[18px]" />
                  播放
                </button>
                <button
                  type="button"
                  className={`${playButtonColors} flex items-center justify-center gap-1.5 h-9 min-w-29 px-4 whitespace-nowrap rounded-full text-[14px] font-semibold disabled:opacity-40 transition-all active:scale-97`}
                  disabled={!metadata.length}
                  onClick={() => playAlbum(true)}
                >
                  <ShuffleIcon className="text-[16px]" />
                  随机播放
                </button>
              </>
            }
          />
        )}
        {loading && (
          <div aria-live="polite" className="online-detail-status">
            <LoadingRing label="正在加载…" />
          </div>
        )}
        {error && (
          <div role="alert" className="online-detail-status">
            <p>{error}</p>
            <button
              type="button"
              className={actionClass}
              onClick={() => {
                setError('');
                setLoading(true);
                setRetry((value) => value + 1);
              }}
            >
              重试
            </button>
          </div>
        )}
        {!loading && !error && (
          <>
            {album && (
              <>
                <section aria-label="专辑曲目">
                  <SongListView
                    songs={metadata}
                    onPlay={(song, index, options, songs) => {
                      void playSong({ song, index, playlist: songs, options, context }).catch(
                        (error) => toast.error(message(error)),
                      );
                    }}
                    context="album_detail"
                    enableDelete={false}
                    hideCover
                    hideArtist
                    hideAlbum
                    disableSort
                    footerSpacerClassName="h-4"
                  />
                </section>
                <footer className="online-album-footer">
                  <p>{onlineReleaseDate(album.album.release_date)}</p>
                  <p>
                    {metadata.length} 首歌曲，
                    {Math.round(metadata.reduce((sum, song) => sum + song.duration, 0) / 60)} 分钟
                  </p>
                  {album.album.company && <p>{album.album.company}</p>}
                </footer>
                {album.album.description && (
                  <details className="online-detail-description">
                    <summary>专辑介绍</summary>
                    <p>{album.album.description}</p>
                  </details>
                )}
                {albumArtist &&
                  moreByArtist?.albumId === album.album.id &&
                  moreByArtist.items.length > 0 && (
                    <MoreByArtistShelf
                      artist={albumArtist.name}
                      onOpenAll={
                        moreByArtist.more
                          ? () =>
                              openOnlineArtistCollection(
                                {
                                  provider: target.provider,
                                  id: albumArtist.id,
                                  name: albumArtist.name,
                                },
                                'albums',
                              )
                          : undefined
                      }
                    >
                      {moreByArtist.items.map(albumCard)}
                    </MoreByArtistShelf>
                  )}
              </>
            )}
            {artist && section && (
              <>
                {section === 'songs' ? (
                  <>
                    <OnlineSongCollection
                      name={artist.name}
                      title="歌曲排行"
                      songs={metadata}
                      onPlay={(song, _index, options) =>
                        playArtistTrack(metadata.indexOf(song), options)
                      }
                      context="artist_detail"
                      hideArtist
                      onEndReached={loadMoreSongs}
                      loading={loadingSongs}
                      error={songsError}
                      onRetry={() => {
                        songRequestPending.current = true;
                        setSongsError('');
                        setLoadingSongs(true);
                        setSongRetry((value) => value + 1);
                      }}
                    />
                  </>
                ) : (
                  <>
                    <OnlineCollectionHeader name={artist.name} title="专辑" />
                    <div className="album-grid">{albums.map(albumCard)}</div>
                    {albumsError && (
                      <p role="alert" className="online-albums-error">
                        {albumsError}
                        <button
                          type="button"
                          onClick={() => {
                            setAlbumsError('');
                            setLoadingAlbums(true);
                            setRetry((value) => value + 1);
                          }}
                        >
                          重试
                        </button>
                      </p>
                    )}
                    <div ref={albumEndRef} aria-hidden="true" className="h-px" />
                    {loadingAlbums && (
                      <p aria-live="polite" className="detail-secondary">
                        <LoadingRing label="正在加载…" />
                      </p>
                    )}
                  </>
                )}
              </>
            )}
            {artist && !section && (
              <>
                <OnlineArtistHeader
                  artist={artist}
                  provider={target.provider}
                  playable={!!metadata.length || songPagination.has_more}
                  busy={playingArtist}
                  onPlay={() => void playArtist()}
                  onInfo={() => setBioOpen(true)}
                />
                <div
                  className={`online-artist-overview${latest ? '' : ' online-artist-overview-no-release'}`}
                >
                  {latest && (
                    <section className="online-latest-release">
                      <h2>最新发行</h2>
                      <div data-music-context-target className="online-latest-card">
                        <OnlineAlbumCover album={latest} provider={target.provider} />
                        <div className="online-latest-text">
                          <span className="detail-secondary">
                            {onlineReleaseDate(latest.release_date)}
                          </span>
                          <button
                            type="button"
                            className="online-latest-title"
                            onClick={(event) =>
                              openOnlineAlbum(
                                target.provider,
                                latest,
                                event.currentTarget.closest<HTMLElement>('.online-latest-card') ??
                                  undefined,
                              )
                            }
                          >
                            {latest.name}
                          </button>
                          {latestCount !== undefined && (
                            <span className="detail-secondary">{latestCount} 首歌曲</span>
                          )}
                        </div>
                      </div>
                    </section>
                  )}
                  {!!metadata.length && (
                    <section className="online-artist-top">
                      <h2>
                        <SectionTitleButton
                          onClick={() => openOnlineArtistCollection(target, 'songs', artist)}
                        >
                          歌曲排行
                        </SectionTitleButton>
                      </h2>
                      <SongShelf songs={topSongs} onPlay={playArtistTrack} />
                    </section>
                  )}
                </div>
                <section className="online-artist-albums">
                  <h2>
                    {hasMoreAlbums ? (
                      <SectionTitleButton
                        onClick={() => openOnlineArtistCollection(target, 'albums')}
                      >
                        专辑
                      </SectionTitleButton>
                    ) : (
                      '专辑'
                    )}
                  </h2>
                  <HorizontalShelf label="专辑" className="album-shelf" alignToCover>
                    {overviewAlbums.map(albumCard)}
                  </HorizontalShelf>
                  {albumsError && (
                    <p role="alert" className="online-albums-error">
                      {albumsError}
                      <button
                        type="button"
                        onClick={() => {
                          setAlbumsError('');
                          setLoadingAlbums(true);
                          setRetry((value) => value + 1);
                        }}
                      >
                        重试
                      </button>
                    </p>
                  )}
                </section>
                <InfoDialog
                  isOpen={bioOpen}
                  onClose={() => setBioOpen(false)}
                  title={artist.name}
                  description={artist.description}
                />
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
