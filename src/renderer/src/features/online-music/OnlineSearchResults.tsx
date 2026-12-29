import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef } from 'react';
import { toast } from 'react-hot-toast';
import clsx from 'clsx';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import LoadingRing from '@/components/common/LoadingRing';
import SectionTitleButton from '@/components/common/SectionTitleButton';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import OnlineCardMenu from '@/features/online-music/OnlineCardMenu';
import { artistRecentItem } from '@/utils/recentCollections';
import OnlineSongCollection, {
  OnlineCollectionHeader,
} from '@/features/online-music/OnlineSongCollection';
import OnlineAlbumCard, { OnlineAlbumCover } from '@/features/online-music/OnlineAlbumCard';
import OnlineArtistCard, { ArtistArtwork } from '@/features/online-music/OnlineArtistCard';
import SongShelf from '@/components/common/SongShelf';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import {
  openOnlineDetail,
  openOnlineSearchCollection,
} from '@/features/online-music/onlineNavigation';
import useOnlineSearchPage from '@/features/online-music/useOnlineSearchPage';
import { rankSearchResults } from '@/features/online-music/searchResults';
import type { TopSearchResult } from '@/features/online-music/searchResults';
import type {
  MusicProvider,
  OnlineArtist,
  OnlineSearchSection,
} from '@/features/online-music/types';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useNavigationStore } from '@/store/useNavigationStore';
import { historyService } from '@/services/historyService';
import type { QueueContext } from '@/utils/historyContext';
import type { SongMetadata } from '@/types';
import { rememberSearchSong, useSearchHistory } from '@/features/search/useSearchHistory';
import '@/features/online-music/OnlineDetailPage.css';
import '@/features/search/SearchResults.css';
import { errorMessage } from '@/utils/errorMessage';

const titles = {
  top: 'search.topResults',
  artists: 'common.artists',
  albums: 'common.albums',
  songs: 'common.songs',
} as const;

function CategoryStatus({
  loading,
  error,
  retry,
  empty,
}: {
  loading: boolean;
  error: string;
  retry: () => void;
  empty: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      {loading && (
        <p aria-live="polite" className="search-status">
          <LoadingRing label={t('online.loading')} />
        </p>
      )}
      {error && (
        <p role="alert" className="search-status">
          {error}
          <button type="button" onClick={retry}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {!loading && !error && empty && <p className="search-status">{t('search.noMatches')}</p>}
    </>
  );
}

export default function OnlineSearchResults({
  provider,
  query,
  section = 'all',
  active: activeDetail,
}: {
  provider: MusicProvider;
  query: string;
  section?: OnlineSearchSection;
  active?: boolean;
}) {
  const { t } = useTranslation();
  const artists = useOnlineSearchPage(
    provider,
    query,
    'artists',
    onlineMusicService.searchArtists,
    ['all', 'top', 'artists'].includes(section),
  );
  const albums = useOnlineSearchPage(
    provider,
    query,
    'albums',
    onlineMusicService.searchAlbums,
    ['all', 'top', 'albums'].includes(section),
  );
  const tracks = useOnlineSearchPage(
    provider,
    query,
    'songs',
    onlineMusicService.search,
    ['all', 'top', 'songs'].includes(section),
  );
  const songs = useMemo(() => tracks.items.map(onlineTrackMetadata), [tracks.items]);
  const top = useMemo(
    () => rankSearchResults(query, artists.items, albums.items, tracks.items),
    [query, artists.items, albums.items, tracks.items],
  );
  const { playSong } = usePlaybackActions();
  const mainActive = useNavigationStore(
    (state) => state.currentPage === 'search' && state.overlayStack.length === 0,
  );
  const active = activeDetail ?? mainActive;
  const root = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  /** Records the played result and returns the queue context that links its plays to it. */
  const searchContext = async (song: SongMetadata, index: number): Promise<QueueContext> => {
    rememberSearchSong(song);
    const searchInteractionId = await historyService
      .recordSearch({
        query,
        scope: 'online',
        action: 'play',
        target_ref: song.online ? `${song.online.provider}:song:${song.online.id}` : null,
        position: index,
        result_count: songs.length,
      })
      .catch((recordError: unknown) => {
        console.error('Failed to record search interaction', recordError);
        return null;
      });
    return { type: 'online-music', name: t('search.online'), id: provider, searchInteractionId };
  };
  const play = (index: number) => {
    const song = songs[index];
    if (!song) return;
    void searchContext(song, index)
      .then((context) =>
        playSong({ song, index, playlist: songs, options: { restartIfCurrent: true }, context }),
      )
      .catch((error) => toast.error(errorMessage(error)));
  };
  const openSection = (next: Exclude<OnlineSearchSection, 'all'>) =>
    openOnlineSearchCollection(provider, query, next);
  const category = section === 'artists' ? artists : section === 'albums' ? albums : tracks;
  const loadMore = category.loadMore;
  const { loading, hasMore, error } = category;
  useEffect(() => {
    const sentinel = end.current;
    if (
      !active ||
      !['artists', 'albums'].includes(section) ||
      loading ||
      !hasMore ||
      error ||
      !sentinel
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        loadMore();
      },
      { root: sentinel.closest('[data-scroll-viewport]'), rootMargin: '0px 0px 240px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [active, section, loading, hasMore, error, loadMore]);

  const heading = (key: Exclude<OnlineSearchSection, 'all'>, more: boolean) => (
    <h2>
      {more ? (
        <SectionTitleButton onClick={() => openSection(key)}>{t(titles[key])}</SectionTitleButton>
      ) : (
        t(titles[key])
      )}
    </h2>
  );
  const rememberEntity = (
    kind: 'artist' | 'album',
    item: { id: string; name: string; cover: string; artists?: { name: string }[] },
  ) =>
    useSearchHistory.getState().remember({
      kind,
      source: provider,
      id: item.id,
      name: item.name,
      cover: item.cover,
      artist: item.artists?.map((artist) => artist.name).join(' / ') ?? '',
    });
  const artistCard = (artist: OnlineArtist) => (
    <OnlineArtistCard
      key={artist.id}
      artist={artist}
      provider={provider}
      onInteract={() => rememberEntity('artist', artist)}
    />
  );
  const topCard = (result: TopSearchResult) => {
    const title = result.kind === 'song' ? result.item.title : result.item.name;
    const open = () => {
      if (result.kind === 'song')
        play(tracks.items.findIndex((track) => track.id === result.item.id));
      else {
        rememberEntity(result.kind, result.item);
        openOnlineDetail(result.kind, { provider, id: result.item.id, name: result.item.name });
      }
    };
    return (
      <article
        key={`${result.kind}:${result.item.id}`}
        data-music-context-target
        data-history-target={
          result.kind === 'song'
            ? `online://${provider}/${result.item.id}`
            : `${provider}:${result.kind}:${result.item.id}`
        }
        className="search-top-card"
      >
        <div className="search-top-artwork">
          {result.kind === 'artist' ? (
            <ArtistArtwork artist={result.item} onOpen={open} />
          ) : result.kind === 'album' ? (
            <OnlineAlbumCover
              album={result.item}
              provider={provider}
              compact
              onInteract={() => rememberEntity('album', result.item)}
            />
          ) : (
            <SongCoverOverlay
              song={onlineTrackMetadata(result.item)}
              className="size-full rounded-cover"
              onPlay={open}
            />
          )}
        </div>
        <div className="min-w-0">
          <button
            type="button"
            className={clsx('search-top-title', result.kind !== 'song' && 'cursor-pointer')}
            onClick={open}
          >
            {title}
          </button>
          <p className="search-top-subtitle">
            {result.kind === 'artist'
              ? t('properties.artist')
              : result.kind === 'album'
                ? t('search.album', {
                    artist: result.item.artists.map((artist) => artist.name).join(' / '),
                  })
                : t('search.song', { artist: result.item.artist })}
          </p>
        </div>
        {result.kind === 'song' ? (
          <SmartMusicContextMenu
            className="search-top-menu"
            items={onlineTrackMetadata(result.item)}
            context="other"
            hideSelect
            variant="clean"
            buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary! hover:opacity-100!"
            onPlay={open}
            tooltipText={t('common.more')}
          />
        ) : result.kind === 'album' ? (
          <OnlineCardMenu
            target={{
              provider,
              id: result.item.id,
              name: result.item.name,
              onInteract: () => rememberEntity('album', result.item),
            }}
            variant="clean"
            className="search-top-menu"
            buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary! hover:opacity-100!"
          />
        ) : (
          <SmartMusicContextMenu
            className="search-top-menu"
            items={artistRecentItem(result.item.name, [], result.item.cover, {
              provider,
              id: result.item.id,
            })}
            context="other"
            hideSelect
            variant="clean"
            buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary! hover:opacity-100!"
            onNavigate={() => rememberEntity('artist', result.item)}
            tooltipText={t('common.more')}
          />
        )}
      </article>
    );
  };
  return (
    <div
      ref={root}
      className={`online-detail ${section === 'all' ? 'search-results' : 'search-collection'}`}
    >
      {section !== 'all' && <DetailScrollHeader />}
      <div
        className={
          section === 'all'
            ? 'search-sections'
            : clsx('online-detail-content', section !== 'songs' && 'even-inset')
        }
      >
        {section !== 'all' && section !== 'songs' && (
          <OnlineCollectionHeader name={query} title={t(titles[section])} />
        )}
        {(section === 'all' || section === 'top') && (
          <section>
            {section === 'all' && heading('top', top.length > 6)}
            <div className="search-top-grid">
              {top.slice(0, section === 'all' ? 6 : 24).map(topCard)}
            </div>
            {!top.length && (artists.loading || albums.loading || tracks.loading) && (
              <p aria-live="polite" className="search-status">
                {t('search.searching')}
              </p>
            )}
          </section>
        )}
        {(section === 'all' || section === 'artists') && (
          <section>
            {section === 'all' && heading('artists', artists.items.length > 10 || artists.hasMore)}
            {section === 'all' ? (
              <HorizontalShelf
                label={t('common.artists')}
                className="search-artist-shelf"
                alignToCover
              >
                {artists.items.slice(0, 25).map(artistCard)}
              </HorizontalShelf>
            ) : (
              <div className="search-artist-grid">{artists.items.map(artistCard)}</div>
            )}
            <CategoryStatus {...artists} empty={!artists.items.length} />
          </section>
        )}
        {(section === 'all' || section === 'albums') && (
          <section>
            {section === 'all' && heading('albums', albums.items.length > 10 || albums.hasMore)}
            {section === 'all' ? (
              <HorizontalShelf label={t('common.albums')} className="album-shelf" alignToCover>
                {albums.items.slice(0, 20).map((album) => (
                  <OnlineAlbumCard
                    key={album.id}
                    album={album}
                    provider={provider}
                    showArtists
                    onInteract={() => rememberEntity('album', album)}
                  />
                ))}
              </HorizontalShelf>
            ) : (
              <div className="album-grid">
                {albums.items.map((album) => (
                  <OnlineAlbumCard
                    key={album.id}
                    album={album}
                    provider={provider}
                    showArtists
                    onInteract={() => rememberEntity('album', album)}
                  />
                ))}
              </div>
            )}
            <CategoryStatus {...albums} empty={!albums.items.length} />
          </section>
        )}
        {(section === 'all' || section === 'songs') && (
          <section>
            {section === 'all' && heading('songs', songs.length > 24 || tracks.hasMore)}
            {section === 'all' ? (
              <>
                <SongShelf
                  songs={songs.slice(0, 24)}
                  onPlay={play}
                  subtitle="artist"
                  label={t('common.songs')}
                />
                <CategoryStatus {...tracks} empty={!songs.length} />
              </>
            ) : (
              <OnlineSongCollection
                name={query}
                title={t('common.songs')}
                songs={songs}
                context="other"
                loading={tracks.loading}
                error={tracks.error}
                onRetry={tracks.retry}
                onEndReached={() => {
                  if (active) tracks.loadMore();
                }}
                onPlay={(song, index, options, orderedSongs) => {
                  void searchContext(song, index)
                    .then((context) =>
                      playSong({ song, index, options, playlist: orderedSongs, context }),
                    )
                    .catch((error) => toast.error(errorMessage(error)));
                }}
              />
            )}
          </section>
        )}
        {['artists', 'albums'].includes(section) && (
          <div ref={end} aria-hidden="true" className="h-px" />
        )}
      </div>
    </div>
  );
}
