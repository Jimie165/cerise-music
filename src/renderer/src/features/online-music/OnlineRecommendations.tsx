import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { IoPlay, IoRefresh, IoShuffle } from 'react-icons/io5';
import { AddToPlaylistIcon, AddToQueueIcon } from '@/components/common/PlaylistActionIcons';
import toast from 'react-hot-toast';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import SongShelf from '@/components/common/SongShelf';
import CoverImage from '@/components/common/CoverImage';
import CardPlayButton from '@/components/common/CardPlayButton';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import OnlineAlbumCard from '@/features/online-music/OnlineAlbumCard';
import { ArtistArtwork } from '@/features/online-music/OnlineSearchResults';
import { openOnlineDetail } from '@/features/online-music/onlineNavigation';
import { moodPlaylistProviders, radioStations } from '@shared/music-catalog';
import type {
  MusicProvider,
  OnlineAlbum,
  OnlineMoodPlaylist,
  OnlinePlaylist,
  OnlineTrack,
  OnlineRecommendationCollection,
} from '@shared/music-catalog';
import '@/features/search/SearchResults.css';
import '@/features/online-music/OnlineRecommendations.css';

function useRecommendation<T>(fetch: () => Promise<T[]>, revision: number) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);
  const cancel = useCallback(() => {
    request.current++;
  }, []);
  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError('');
    try {
      const result = await fetch();
      if (id === request.current) setItems(result);
    } catch (reason) {
      if (id === request.current)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [fetch]);
  useEffect(() => {
    let disposed = false;
    void Promise.resolve().then(() => {
      if (!disposed) void load();
    });
    return () => {
      disposed = true;
      cancel();
    };
  }, [load, revision, cancel]);
  return { items, loading, error, load };
}
/** 'add' opens the add-to-playlist sheet with the collection's songs. */
export type PlayMode = 'play' | 'shuffle' | 'queue' | 'add';
/** Hover overlay shared by every card: dims the cover and fades in its buttons. */
const revealClass =
  'cover-reveal recommendation-cover-actions group-hover:[--cover-reveal:1] group-focus-within:[--cover-reveal:1]';
function CollectionCard({
  name,
  cover,
  onOpen,
  onPlay,
  subtitle,
}: {
  name: string;
  cover: string | undefined;
  onOpen: (element: HTMLElement) => void;
  onPlay: (mode: PlayMode) => void;
  subtitle?: string;
}) {
  return (
    <article data-music-context-target className="recommendation-collection group">
      <div data-shelf-cover className="recommendation-collection-cover">
        <button
          aria-label={`打开${name}`}
          onClick={(event) => onOpen(event.currentTarget)}
          className="size-full"
        >
          <CoverImage src={cover} className="size-full object-cover" />
        </button>
        <div className={revealClass}>
          <CardPlayButton variant="cover" onClick={() => onPlay('play')} />
          <MusicContextMenu
            className="absolute bottom-3 right-3"
            variant="cover"
            tooltipText="更多"
            type="playlist"
            hideSelect
            onPlay={() => onPlay('play')}
            onShuffle={() => onPlay('shuffle')}
            onAddToQueue={() => onPlay('queue')}
            onAddToPlaylist={() => onPlay('add')}
          />
        </div>
      </div>
      <button
        className="recommendation-collection-title"
        onClick={(event) => onOpen(event.currentTarget)}
      >
        {name}
      </button>
      {subtitle && <p className="recommendation-collection-subtitle">{subtitle}</p>}
    </article>
  );
}
/** One card of the highlights row: the best item of some shelf below, with why it was picked. */
interface Highlight {
  key: string;
  reason: string;
  title: string;
  subtitle: string;
  /** A cover image, or the index of a generated station artwork. */
  cover: string | number;
  open: (element: HTMLElement) => void;
  play: (mode: PlayMode) => void;
  /** A station is an endless stream rather than a fixed track list: it can only be played. */
  station?: boolean;
}
const moodOfHour = (hour: number): string =>
  hour >= 6 && hour < 11
    ? '快乐'
    : hour >= 11 && hour < 17
      ? '专注'
      : hour >= 17 && hour < 20
        ? '运动'
        : hour >= 20 && hour < 23
          ? '治愈'
          : '夜晚';
const artistsOf = (tracks: OnlineTrack[]): string => {
  const names = [...new Set(tracks.map((track) => track.artist).filter(Boolean))];
  return names.length > 3 ? `${names.slice(0, 3).join('、')} 等` : names.join('、');
};
function HighlightCard({
  item,
  onMenu,
}: {
  item: Highlight;
  onMenu: (item: Highlight, x: number, y: number) => void;
}) {
  return (
    <article data-music-context-target className="recommendation-feature group">
      <div
        data-shelf-cover
        role="presentation"
        className={`recommendation-feature-cover ${typeof item.cover === 'number' ? `station-art-${item.cover}` : ''}`}
        onContextMenu={(event) => {
          event.preventDefault();
          onMenu(item, event.clientX, event.clientY);
        }}
      >
        {typeof item.cover === 'string' && (
          <CoverImage src={item.cover} className="size-full object-cover" />
        )}
        <button
          aria-label={`打开${item.title}`}
          className="absolute inset-0"
          onClick={(event) => item.open(event.currentTarget)}
        />
        <div className="recommendation-feature-shade" />
        <div className={revealClass}>
          <div className="recommendation-feature-text">
            <CardPlayButton
              variant="cover"
              className="!bottom-full !left-auto !right-0 mb-3"
              onClick={() => item.play('play')}
            />
            <p>{item.reason}</p>
            <button onClick={(event) => item.open(event.currentTarget)}>{item.title}</button>
            {item.subtitle && <span>{item.subtitle}</span>}
          </div>
        </div>
      </div>
    </article>
  );
}
function SectionStatus({
  loading,
  error,
  empty,
  retry,
}: {
  loading: boolean;
  error: string;
  empty: boolean;
  retry: () => void;
}) {
  if (error)
    return (
      <div role="alert" className="recommendation-status">
        <span>{error}</span>
        <button onClick={retry}>重试</button>
      </div>
    );
  if (loading && empty)
    return (
      <div aria-label="正在加载推荐" className="recommendation-skeleton" aria-busy="true">
        {[0, 1, 2, 3, 4].map((n) => (
          <span key={n} />
        ))}
      </div>
    );
  if (empty) return <p className="recommendation-status">平台暂未提供推荐内容</p>;
  return null;
}
export default function OnlineRecommendations({
  provider,
  revision,
  onOpenPlaylist,
  onPlayPlaylist,
  afterHighlights,
}: {
  provider: MusicProvider;
  revision: number;
  /** Shown right below the highlights, as Apple Music does with recently played. */
  afterHighlights?: ReactNode;
  onOpenPlaylist: (playlist: OnlinePlaylist, card: HTMLElement, tracks?: OnlineTrack[]) => void;
  onPlayPlaylist: (playlist: OnlinePlaylist, mode: PlayMode) => void;
}) {
  const fetchDaily = useCallback(() => onlineMusicService.dailySongs(provider), [provider]);
  const fetchFm = useCallback(() => onlineMusicService.personalFm(provider), [provider]);
  const fetchCollections = useCallback(
    () => onlineMusicService.recommendedCollections(provider),
    [provider],
  );
  const fetchReleases = useCallback(() => onlineMusicService.newReleases(provider), [provider]);
  const hasMoods = moodPlaylistProviders.includes(provider);
  const [currentMood, setCurrentMood] = useState('');
  const fetchMoods = useCallback((): Promise<OnlineMoodPlaylist[]> => {
    // Re-evaluated on every refresh so the highlighted mood follows the time of day.
    setCurrentMood(moodOfHour(new Date().getHours()));
    return hasMoods ? onlineMusicService.moodPlaylists(provider) : Promise.resolve([]);
  }, [provider, hasMoods]);
  const fetchArtists = useCallback(() => onlineMusicService.followedArtists(provider), [provider]);
  const daily = useRecommendation(fetchDaily, revision);
  const fm = useRecommendation(fetchFm, revision);
  const collections = useRecommendation(fetchCollections, revision);
  const releases = useRecommendation(fetchReleases, revision);
  const moods = useRecommendation(fetchMoods, revision);
  const artists = useRecommendation(fetchArtists, revision);
  const [tuning, setTuning] = useState('');
  /** Plays tracks that are fetched on demand, such as a station or an album. */
  const playFetched = async (
    busy: string,
    name: string,
    load: () => Promise<OnlineTrack[]>,
    mode: PlayMode = 'play',
  ) => {
    if (tuning) return;
    setTuning(busy);
    try {
      const tracks = await load();
      if (!tracks.length) throw new Error('暂无可播放的歌曲');
      play(tracks, 0, name, mode);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setTuning('');
    }
  };
  const playStation = (station: { id: string; name: string }) =>
    playFetched(station.id, station.name, () =>
      onlineMusicService.personalFm(provider, station.id),
    );
  // Recommended playlists come without their songs; the first page of each playlist that can be
  // highlighted is read so its card can name the artists inside, like the other highlights.
  const [playlistArtists, setPlaylistArtists] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    for (const collection of collections.items.slice(0, 3)) {
      if (collection.kind !== 'playlist') continue;
      const { id } = collection.playlist;
      onlineMusicService
        .tracks(provider, id, 1)
        .then((page) => {
          if (active)
            setPlaylistArtists((current) => ({ ...current, [id]: artistsOf(page.items) }));
        })
        .catch(console.error);
    }
    return () => {
      active = false;
    };
  }, [provider, collections.items]);
  const [highlightMenu, setHighlightMenu] = useState<{
    item: Highlight;
    x: number;
    y: number;
  } | null>(null);
  const { playList, shufflePlay } = usePlaybackActions();
  const play = (tracks: OnlineTrack[], index: number, name: string, mode: PlayMode = 'play') => {
    if (!tracks.length) return;
    const songs = tracks.map(onlineTrackMetadata);
    const context = { type: 'online-music', name, id: provider };
    if (mode === 'add') {
      useAddToPlaylistStore.getState().open(songs, { fromPlaylist: true });
      return;
    }
    if (mode === 'queue') {
      useLibraryStore.getState().addMultipleToNext(songs, true, context);
      toast.success('已加入播放队列');
      return;
    }
    void (
      mode === 'shuffle'
        ? shufflePlay({ songs, context })
        : playList({ songs, startIndex: index, context })
    ).catch((reason) => toast.error(reason instanceof Error ? reason.message : String(reason)));
  };
  /** Song collections open in the playlist page too, carrying their songs with them. */
  const open = (collection: OnlineRecommendationCollection, element: HTMLElement) => {
    if (collection.kind === 'playlist') onOpenPlaylist(collection.playlist, element);
    else
      onOpenPlaylist(
        {
          id: `card-${collection.id}`,
          name: collection.name,
          cover: collection.tracks[0]?.cover ?? '',
          count: collection.tracks.length,
          owned: false,
        },
        element,
        collection.tracks,
      );
  };
  const collectionHighlight = (collection: OnlineRecommendationCollection): Highlight =>
    collection.kind === 'playlist'
      ? {
          key: `playlist:${collection.playlist.id}`,
          reason: '专属推荐',
          title: collection.playlist.name,
          subtitle: playlistArtists[collection.playlist.id] ?? '',
          cover: collection.playlist.cover,
          open: (element) => onOpenPlaylist(collection.playlist, element),
          play: (mode) => onPlayPlaylist(collection.playlist, mode),
        }
      : {
          key: `songs:${collection.id}`,
          reason: '专属推荐',
          title: collection.name,
          subtitle: artistsOf(collection.tracks),
          cover: collection.tracks[0]?.cover ?? '',
          open: (element) => open(collection, element),
          play: (mode) => play(collection.tracks, 0, collection.name, mode),
        };
  const stationHighlight = (station: { id: string; name: string }, art: number): Highlight => ({
    key: `station:${station.id}`,
    reason: '专属电台',
    title: station.name,
    subtitle: '',
    cover: art,
    open: () => void playStation(station),
    play: () => void playStation(station),
    station: true,
  });
  const albumHighlight = (album: OnlineAlbum): Highlight => ({
    key: `album:${album.id}`,
    reason: '最新发行',
    title: album.name,
    subtitle: album.artists.map((artist) => artist.name).join('、'),
    cover: album.cover,
    open: () => openOnlineDetail('album', { provider, id: album.id, name: album.name }),
    play: (mode) =>
      void playFetched(
        `album:${album.id}`,
        album.name,
        async () => (await onlineMusicService.album(provider, album.id)).tracks,
        mode,
      ),
  });
  // Picks the most relevant item of each shelf in a fixed priority, then tops up from the
  // runners-up. It waits for every shelf so cards never shift while requests settle.
  const sources = [daily, fm, collections, releases, moods, artists];
  const highlightsReady = sources.every((source) => !source.loading);
  const highlights: Highlight[] = [];
  if (highlightsReady) {
    const add = (item: Highlight | undefined) => {
      if (item && highlights.length < 9 && !highlights.some((x) => x.key === item.key))
        highlights.push(item);
    };
    if (daily.items.length)
      add({
        key: 'daily',
        reason: '每日推荐',
        title: '今日歌单',
        subtitle: artistsOf(daily.items),
        cover: daily.items[0]?.cover ?? '',
        open: (element) =>
          open({ kind: 'songs', id: 'daily', name: '每日推荐', tracks: daily.items }, element),
        play: (mode) => play(daily.items, 0, '每日推荐', mode),
      });
    // New releases already come from the artists in the user's playlists.
    releases.items.slice(0, 2).forEach((album) => add(albumHighlight(album)));
    const [topCollection, ...otherCollections] = collections.items;
    if (topCollection) add(collectionHighlight(topCollection));
    const station = radioStations[provider][0];
    if (station) add({ ...stationHighlight(station, 0), subtitle: artistsOf(fm.items) });
    const mood = moods.items.find((item) => item.mood === currentMood);
    if (mood)
      add({
        key: `playlist:${mood.playlist.id}`,
        reason: '此刻心情',
        title: mood.playlist.name,
        subtitle: mood.mood,
        cover: mood.playlist.cover,
        open: (element) => onOpenPlaylist(mood.playlist, element),
        play: (mode) => onPlayPlaylist(mood.playlist, mode),
      });
    otherCollections.slice(0, 2).forEach((collection) => add(collectionHighlight(collection)));
  }
  return (
    <div className="online-recommendations">
      {(!highlightsReady || !!highlights.length) && (
        <section aria-labelledby="highlight-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="highlight-recommendations-title">专属精选</h2>
          </header>
          {highlightsReady ? (
            <HorizontalShelf label="专属精选" className="recommendation-feature-shelf" alignToCover>
              {highlights.map((item) => (
                <HighlightCard
                  key={item.key}
                  item={item}
                  onMenu={(target, x, y) => setHighlightMenu({ item: target, x, y })}
                />
              ))}
            </HorizontalShelf>
          ) : (
            <div
              aria-label="正在加载推荐"
              aria-busy="true"
              className="recommendation-skeleton recommendation-feature-skeleton"
            >
              {[0, 1, 2, 3].map((n) => (
                <span key={n} />
              ))}
            </div>
          )}
        </section>
      )}
      {afterHighlights}
      <section aria-labelledby="daily-recommendations-title">
        <header className="recommendation-heading">
          <h2 id="daily-recommendations-title">每日推荐</h2>
          <button
            disabled={!daily.items.length || daily.loading}
            onClick={() => play(daily.items, 0, '每日推荐')}
          >
            <IoPlay aria-hidden="true" />
            播放全部
          </button>
        </header>
        <SectionStatus {...daily} empty={!daily.items.length} retry={() => void daily.load()} />
        {!!daily.items.length && (
          <SongShelf
            label="每日推荐"
            subtitle="artist"
            songs={daily.items.map(onlineTrackMetadata)}
            onPlay={(index) => play(daily.items, index, '每日推荐')}
          />
        )}
      </section>
      <section aria-labelledby="fm-recommendations-title">
        <header className="recommendation-heading">
          <h2 id="fm-recommendations-title">猜你喜欢</h2>
          <button disabled={fm.loading} onClick={() => void fm.load()}>
            <IoRefresh aria-hidden="true" className={fm.loading ? 'animate-spin' : ''} />
            换一批
          </button>
        </header>
        <SectionStatus {...fm} empty={!fm.items.length} retry={() => void fm.load()} />
        {!!fm.items.length && (
          <SongShelf
            label="猜你喜欢"
            subtitle="artist"
            songs={fm.items.map(onlineTrackMetadata)}
            onPlay={(index) => play(fm.items, index, '猜你喜欢')}
          />
        )}
      </section>
      <section aria-labelledby="playlist-recommendations-title">
        <header className="recommendation-heading">
          <h2 id="playlist-recommendations-title">
            {provider === 'kugou' ? '为你推荐' : '推荐歌单'}
          </h2>
        </header>
        <SectionStatus
          {...collections}
          empty={!collections.items.length}
          retry={() => void collections.load()}
        />
        {!!collections.items.length && (
          <HorizontalShelf
            label="推荐精选"
            className="recommendation-collection-shelf"
            alignToCover
          >
            {collections.items.map((collection) => {
              const playlist = collection.kind === 'playlist' ? collection.playlist : null;
              const name = playlist?.name ?? (collection.kind === 'songs' ? collection.name : '');
              const id = playlist?.id ?? (collection.kind === 'songs' ? collection.id : '');
              const cover =
                playlist?.cover ?? (collection.kind === 'songs' ? collection.tracks[0]?.cover : '');
              return (
                <CollectionCard
                  key={id}
                  name={name}
                  cover={cover}
                  onOpen={(element) => open(collection, element)}
                  onPlay={(mode) => {
                    if (playlist) onPlayPlaylist(playlist, mode);
                    else if (collection.kind === 'songs') play(collection.tracks, 0, name, mode);
                  }}
                />
              );
            })}
          </HorizontalShelf>
        )}
      </section>
      <section aria-labelledby="station-recommendations-title">
        <header className="recommendation-heading">
          <h2 id="station-recommendations-title">专属电台</h2>
        </header>
        <HorizontalShelf label="专属电台" className="recommendation-collection-shelf" alignToCover>
          {radioStations[provider].map((station, index) => (
            <article key={station.id} className="recommendation-collection group">
              <div
                data-shelf-cover
                role="presentation"
                className={`recommendation-collection-cover recommendation-station station-art-${index}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setHighlightMenu({
                    item: stationHighlight(station, index),
                    x: event.clientX,
                    y: event.clientY,
                  });
                }}
              >
                <button
                  aria-label={`播放${station.name}`}
                  aria-busy={tuning === station.id}
                  disabled={!!tuning}
                  onClick={() => void playStation(station)}
                  className="size-full"
                />
                <div className={revealClass}>
                  <CardPlayButton
                    variant="cover"
                    className="recommendation-station-play bottom-1/2! left-1/2! -translate-x-1/2 translate-y-1/2"
                    onClick={() => void playStation(station)}
                  />
                </div>
              </div>
              <span className="recommendation-collection-title">{station.name}</span>
            </article>
          ))}
        </HorizontalShelf>
      </section>
      {/* Followed artists may have nothing recent, so an empty shelf is left out. */}
      {(releases.loading || !!releases.error || !!releases.items.length) && (
        <section aria-labelledby="release-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="release-recommendations-title">最新发行</h2>
          </header>
          <SectionStatus
            {...releases}
            empty={!releases.items.length}
            retry={() => void releases.load()}
          />
          {!!releases.items.length && (
            <HorizontalShelf
              label="最新发行"
              className="recommendation-collection-shelf"
              alignToCover
            >
              {releases.items.map((album) => (
                <OnlineAlbumCard key={album.id} album={album} provider={provider} showArtists />
              ))}
            </HorizontalShelf>
          )}
        </section>
      )}
      {hasMoods && (
        <section aria-labelledby="mood-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="mood-recommendations-title">心情主场</h2>
          </header>
          <SectionStatus {...moods} empty={!moods.items.length} retry={() => void moods.load()} />
          {!!moods.items.length && (
            <HorizontalShelf
              label="心情主场"
              className="recommendation-collection-shelf"
              alignToCover
            >
              {moods.items.map(({ mood, playlist }) => (
                <CollectionCard
                  key={mood}
                  name={mood}
                  subtitle={playlist.name}
                  cover={playlist.cover}
                  onOpen={(element) => onOpenPlaylist(playlist, element)}
                  onPlay={(mode) => onPlayPlaylist(playlist, mode)}
                />
              ))}
            </HorizontalShelf>
          )}
        </section>
      )}
      {(artists.loading || !!artists.error || !!artists.items.length) && (
        <section aria-labelledby="artist-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="artist-recommendations-title">喜爱的艺人</h2>
          </header>
          <SectionStatus
            {...artists}
            empty={!artists.items.length}
            retry={() => void artists.load()}
          />
          {!!artists.items.length && (
            <HorizontalShelf label="喜爱的艺人" className="search-artist-shelf" alignToCover>
              {artists.items.map((artist) => (
                <article key={artist.id} className="search-artist">
                  <ArtistArtwork artist={artist} provider={provider} />
                  <button
                    type="button"
                    className="search-artist-name"
                    onClick={() =>
                      openOnlineDetail('artist', { provider, id: artist.id, name: artist.name })
                    }
                  >
                    {artist.name}
                  </button>
                </article>
              ))}
            </HorizontalShelf>
          )}
        </section>
      )}
      {highlightMenu && (
        <SmartCursorContextMenu
          x={highlightMenu.x}
          y={highlightMenu.y}
          menuGroups={[
            highlightMenu.item.station
              ? [
                  {
                    id: 'play',
                    label: `播放“${highlightMenu.item.title}”`,
                    icon: IoPlay,
                    onClick: () => highlightMenu.item.play('play'),
                  },
                ]
              : [
                  {
                    id: 'play',
                    label: '播放',
                    icon: IoPlay,
                    onClick: () => highlightMenu.item.play('play'),
                  },
                  {
                    id: 'shuffle',
                    label: '随机播放',
                    icon: IoShuffle,
                    onClick: () => highlightMenu.item.play('shuffle'),
                  },
                  {
                    id: 'queue',
                    label: '加入播放队列',
                    icon: AddToQueueIcon,
                    onClick: () => highlightMenu.item.play('queue'),
                  },
                  {
                    id: 'add-to',
                    label: '添加到播放列表...',
                    icon: AddToPlaylistIcon,
                    onClick: () => highlightMenu.item.play('add'),
                  },
                ],
          ]}
          onClose={() => setHighlightMenu(null)}
        />
      )}
    </div>
  );
}
