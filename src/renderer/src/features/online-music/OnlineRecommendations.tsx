import { useTranslation } from 'react-i18next';
import ArtistPortrait from '@/components/common/ArtistPortrait';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import clsx from 'clsx';
import { IoCheckmarkCircle, IoEllipseOutline, IoPlay } from 'react-icons/io5';
import toast from 'react-hot-toast';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import NearbyShelf from '@/components/common/NearbyShelf';
import SectionTitleButton from '@/components/common/SectionTitleButton';
import SongShelf from '@/components/common/SongShelf';
import CoverImage from '@/components/common/CoverImage';
import SharedCover from '@/components/common/SharedCover';
import CardPlayButton from '@/components/common/CardPlayButton';
import OnlineCardMenu, { type OnlineCardTarget } from '@/features/online-music/OnlineCardMenu';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import { CollectionGroups } from '@/features/online-music/LibraryActions';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import OnlineAlbumCard from '@/features/online-music/OnlineAlbumCard';
import OnlineArtistCard from '@/features/online-music/OnlineArtistCard';
import {
  openOnlineAlbum,
  openOnlineFollowedArtists,
  openOnlineReleases,
} from '@/features/online-music/onlineNavigation';
import {
  loadRecommendation,
  recommendationEntry,
} from '@/features/online-music/onlineRecommendationCache';
import { radioStations } from '@shared/music-catalog';
import type {
  MusicProvider,
  OnlineAlbum,
  OnlinePlaylist,
  OnlineTrack,
  OnlineRecommendationCollection,
} from '@shared/music-catalog';
import '@/features/online-music/OnlineRecommendations.css';
import type { QueueContext } from '@/utils/historyContext';
import { createRadioPlaybackController } from '@/features/online-music/startRadioPlayback';
import { sortAlbumSongs } from '@/utils/songSort';
import { recommendationSource } from '@/utils/recommendation';
import RefreshButton from '@/components/common/RefreshButton';

import {
  useCollectionActions,
  useHighlightMenu,
  artistsOf,
} from '@/features/online-music/useRecommendationActions';
import { errorMessage } from '@/utils/errorMessage';
export const SHELF_LIMIT = 12;
function StationArtwork({ covers: [src, ...companions] }: { covers: string[] }) {
  return <ArtistPortrait src={src} companions={companions} />;
}

function useRecommendation<T>(
  key: string,
  fetch: () => Promise<T[]>,
  revision: number,
  daily = false,
) {
  const [items, setItems] = useState<T[]>(() => recommendationEntry<T>(key).items ?? []);
  const [loading, setLoading] = useState(() => recommendationEntry(key).items === undefined);
  const [ready, setReady] = useState(() => recommendationEntry(key).items !== undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const cancel = useCallback(() => {
    request.current++;
  }, []);
  const load = useCallback(
    async (force = true) => {
      const id = ++request.current;
      setRefreshing(true);
      const cached = recommendationEntry<T>(key).items;
      if (cached !== undefined) setItems(cached);
      setLoading(cached === undefined);
      setError('');
      try {
        const result = await loadRecommendation(key, fetch, daily, force);
        if (id === request.current) setItems(result);
      } catch (reason) {
        if (id === request.current) {
          if (cached === undefined) setError(errorMessage(reason));
          else console.error('推荐更新失败，保留缓存', reason);
        }
      } finally {
        if (id === request.current) {
          setReady(true);
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [key, fetch, daily],
  );
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      await load(false);
      if (disposed) return;
      const remaining = recommendationEntry(key).expiresAt - Date.now();
      timer = setTimeout(() => void refresh(), remaining > 0 ? remaining : 60 * 60 * 1000);
    };
    void Promise.resolve().then(() => {
      if (!disposed) void refresh();
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      cancel();
    };
  }, [key, load, revision, cancel]);
  return { items, loading, refreshing, ready, error, load };
}
/** 'add' opens the add-to-playlist sheet with the collection's songs. */
export type PlayMode = 'play' | 'shuffle' | 'queue' | 'add';
/** Hover overlay shared by every card: dims the cover and fades in its buttons. */
const revealClass =
  'cover-reveal recommendation-cover-actions group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions';
export function CollectionCard({
  target,
  historyTarget,
  name,
  cover,
  onOpen,
  onPlay,
  subtitle,
}: {
  target: OnlineCardTarget;
  historyTarget?: string;
  name: string;
  cover: string | undefined;
  onOpen: (element: HTMLElement) => void;
  onPlay: (mode: PlayMode) => void;
  subtitle?: string;
}) {
  const { t } = useTranslation();
  const layoutId = useId();
  return (
    <article
      data-music-context-target
      data-history-target={historyTarget}
      className="recommendation-collection group"
    >
      <SharedCover layoutId={layoutId} data-shelf-cover className="recommendation-collection-cover">
        <button
          aria-label={t('common.openItem', { name })}
          onClick={(event) => onOpen(event.currentTarget)}
          className="size-full cursor-pointer"
        >
          <CoverImage src={cover} className="size-full object-cover" />
        </button>
        <div className={revealClass}>
          <CardPlayButton variant="cover" onClick={() => onPlay('play')} />
          <OnlineCardMenu className="absolute bottom-3 right-3" target={target} />
        </div>
      </SharedCover>
      <button
        className="recommendation-collection-title cursor-pointer"
        onClick={(event) => onOpen(event.currentTarget.closest('article')!)}
      >
        {name}
      </button>
      {subtitle && <p className="recommendation-collection-subtitle">{subtitle}</p>}
    </article>
  );
}
/** One card of the highlights row: the best item of some shelf below, with why it was picked. */
export interface Highlight {
  target?: OnlineCardTarget;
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
  portraits?: string[];
}
export function HighlightCard({
  item,
  onMenu,
}: {
  item: Highlight;
  onMenu: (item: Highlight, x: number, y: number) => void;
}) {
  const { t } = useTranslation();
  const layoutId = useId();
  const Cover = item.station ? 'div' : SharedCover;
  return (
    <article
      data-music-context-target
      data-history-target={item.key}
      className="recommendation-feature group"
    >
      <Cover
        {...(!item.station && { layoutId })}
        data-shelf-cover
        role="presentation"
        className={`recommendation-feature-cover ${!item.portraits && typeof item.cover === 'number' ? `station-art-${item.cover}` : ''}`}
        onContextMenu={
          item.target || !item.station
            ? undefined
            : (event) => {
                event.preventDefault();
                onMenu(item, event.clientX, event.clientY);
              }
        }
      >
        {typeof item.cover === 'string' && (
          <CoverImage src={item.cover} thumbnail={768} className="size-full object-cover" />
        )}
        <button
          aria-label={t('common.openItem', { name: item.title })}
          className={clsx('absolute inset-0', !item.station && 'cursor-pointer')}
          onClick={(event) => item.open(event.currentTarget)}
        />
        {item.portraits && <StationArtwork covers={item.portraits} />}
        <div className="recommendation-feature-shade" />
        <div className={revealClass}>
          {item.target ? (
            <OnlineCardMenu target={item.target} className="absolute top-3 right-3" />
          ) : (
            !item.station && (
              <MusicContextMenu
                className="absolute top-3 right-3"
                variant="cover"
                tooltipText={t('player.more')}
                renderGroups={(render) => (
                  <CollectionGroups
                    type="playlist"
                    name={item.title}
                    songs={[]}
                    onPlay={() => item.play('play')}
                    onShuffle={() => item.play('shuffle')}
                    onQueue={() => item.play('queue')}
                    onAddToPlaylist={() => item.play('add')}
                    render={render}
                  />
                )}
              />
            )
          )}
          <div className="recommendation-feature-text">
            <CardPlayButton
              variant="cover"
              className="bottom-full! left-auto! right-0! mb-3"
              onClick={() => item.play('play')}
            />
            <p>{item.reason}</p>
            <button
              className={clsx(!item.station && 'cursor-pointer')}
              onClick={(event) => item.open(event.currentTarget)}
            >
              {item.title}
            </button>
            {item.subtitle && <span>{item.subtitle}</span>}
          </div>
        </div>
      </Cover>
    </article>
  );
}

export function StationCard({
  item,
  busy = false,
  disabled = false,
  setHighlightMenu,
  selection,
  onContextMenu,
}: {
  item: Highlight;
  busy?: boolean;
  disabled?: boolean;
  setHighlightMenu: ReturnType<typeof useHighlightMenu>['setHighlightMenu'];
  selection?: {
    mode: boolean;
    selected: boolean;
    onToggle: () => void;
  };
  onContextMenu?: (event: MouseEvent) => void;
}) {
  const { t } = useTranslation();
  const selectionMode = selection?.mode ?? false;
  const isSelected = selection?.selected ?? false;
  return (
    <article
      data-history-target={item.key}
      role="presentation"
      className={clsx('recommendation-collection group', selectionMode && 'select-none')}
      onClick={
        selectionMode
          ? (event) => {
              event.stopPropagation();
              selection?.onToggle();
            }
          : undefined
      }
      onContextMenu={
        onContextMenu
          ? (event) => {
              onContextMenu(event);
            }
          : undefined
      }
    >
      <div
        data-shelf-cover
        role="presentation"
        className={clsx(
          'recommendation-collection-cover recommendation-station',
          !item.portraits && `station-art-${item.cover}`,
        )}
        onContextMenu={
          onContextMenu
            ? undefined
            : (event) => {
                event.preventDefault();
                setHighlightMenu({
                  item,
                  x: event.clientX,
                  y: event.clientY,
                });
              }
        }
      >
        {item.portraits && <StationArtwork covers={item.portraits} />}
        {!selectionMode && (
          <button
            aria-label={t('common.playItem', { name: item.title })}
            aria-busy={busy}
            disabled={disabled}
            onClick={() => item.play('play')}
            className="size-full"
          />
        )}
        {isSelected && (
          <div className="absolute inset-0 bg-black/30 z-10 transition-opacity duration-150" />
        )}
        {selectionMode && (
          <div className="absolute top-2.5 left-2.5 z-20">
            <div className="size-6 rounded-md bg-white/80 dark:bg-black/65 backdrop-blur-md flex items-center justify-center transition-colors">
              {isSelected ? (
                <IoCheckmarkCircle className="selection-accent text-primary text-xl" />
              ) : (
                <IoEllipseOutline className="text-on-surface/75 text-xl" />
              )}
            </div>
          </div>
        )}
        {!selectionMode && (
          <div className={revealClass}>
            <CardPlayButton
              variant="cover"
              className="recommendation-station-play bottom-1/2! left-1/2! -translate-x-1/2 translate-y-1/2"
              onClick={() => item.play('play')}
            />
          </div>
        )}
      </div>
      <span
        className={clsx(
          'recommendation-collection-title',
          isSelected && 'text-primary font-medium',
        )}
      >
        {item.title}
      </span>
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
  const { t } = useTranslation();
  if (error)
    return (
      <div role="alert" className="recommendation-status">
        <span>{error}</span>
        <button onClick={retry}>{t('common.retry')}</button>
      </div>
    );
  if (loading && empty)
    return (
      <div
        aria-label={t('online.loadingRecommendations')}
        className="recommendation-skeleton"
        aria-busy="true"
      >
        {[0, 1, 2, 3, 4].map((n) => (
          <span key={n} />
        ))}
      </div>
    );
  if (empty) return <p className="recommendation-status">{t('online.noRecommendations')}</p>;
  return null;
}
export default function OnlineRecommendations({
  provider,
  accountId,
  revision,
  headerActions,
  onOpenPlaylist,
  onPlayPlaylist,
  afterHighlights,
}: {
  provider: MusicProvider;
  accountId: string;
  revision: number;
  /** Receives whether any shelf is still fetching, so a refresh control can show progress. */
  headerActions?: (refreshing: boolean) => ReactNode;
  /** Shown right below the highlights. */
  afterHighlights?: ReactNode;
  onOpenPlaylist: (playlist: OnlinePlaylist, card: HTMLElement, tracks?: OnlineTrack[]) => void;
  onPlayPlaylist: (playlist: OnlinePlaylist, mode: PlayMode) => void;
}) {
  const { t } = useTranslation();
  const fetchDaily = useCallback(() => onlineMusicService.dailySongs(provider), [provider]);
  const fetchFm = useCallback(() => onlineMusicService.personalFm(provider), [provider]);
  const fetchCollections = useCallback(
    () => onlineMusicService.recommendedCollections(provider),
    [provider],
  );
  const fetchReleases = useCallback(() => onlineMusicService.newReleases(provider), [provider]);
  const fetchHome = useCallback(() => onlineMusicService.homeRecommendations(provider), [provider]);
  const fetchArtists = useCallback(() => onlineMusicService.followedArtists(provider), [provider]);
  const scope = `${provider}:${accountId}`;
  const daily = useRecommendation(`${scope}/daily`, fetchDaily, revision, true);
  const fm = useRecommendation(`${scope}/fm`, fetchFm, revision, true);
  const collections = useRecommendation(`${scope}/collections`, fetchCollections, revision);
  const releases = useRecommendation(`${scope}/releases`, fetchReleases, revision);
  const home = useRecommendation(`${scope}/home`, fetchHome, revision);
  const artists = useRecommendation(`${scope}/artists`, fetchArtists, revision);
  const [tuning, setTuning] = useState('');
  const [radio] = useState(createRadioPlaybackController);
  useEffect(
    () => () => {
      radio.cancel();
    },
    [scope, radio],
  );
  /** Plays a collection whose tracks are fetched on demand. */
  const playFetched = async (
    busy: string,
    load: () => Promise<OnlineTrack[]>,
    mode: PlayMode,
    context: QueueContext,
  ) => {
    if (tuning) return;
    setTuning(busy);
    try {
      const tracks = await load();
      if (!tracks.length) throw new Error('NO_SONGS: 暂无可播放的歌曲');
      play(tracks, context, mode);
    } catch (reason) {
      toast.error(errorMessage(reason));
    } finally {
      setTuning('');
    }
  };
  const playStation = useCallback(
    async (station: { id: string; name: string }) => {
      if (radio.busy || tuning) return;
      setTuning(`station:${station.id}`);
      try {
        await radio.play(provider, accountId, station);
      } catch (reason) {
        toast.error(errorMessage(reason));
      } finally {
        setTuning('');
      }
    },
    [provider, accountId, tuning, radio],
  );
  // Recommended playlists come without their songs; the first page of each playlist that can be
  // highlighted is read so its card can name the artists inside, like the other highlights.
  const [playlistArtists, setPlaylistArtists] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    const candidates = [
      ...collections.items.slice(0, 3),
      ...home.items.slice(0, 3).flatMap((section) => section.items.slice(0, 1)),
    ];
    for (const collection of candidates) {
      if (collection.kind !== 'playlist') continue;
      const { id } = collection.playlist;
      void loadRecommendation(
        `${scope}/playlist-artists:${id}`,
        async () => (await onlineMusicService.tracks(provider, id, 1)).items,
      )
        .then((tracks) => {
          if (active) setPlaylistArtists((current) => ({ ...current, [id]: artistsOf(tracks) }));
        })
        .catch(console.error);
    }
    return () => {
      active = false;
    };
  }, [provider, scope, collections.items, home.items, revision]);
  const { setHighlightMenu, menu } = useHighlightMenu();
  const { playSong } = usePlaybackActions();
  const playCollection = useCollectionActions();
  const dailySongs = recommendationSource({ kind: 'dailySongs' });
  const guessYouLike = recommendationSource({ kind: 'guessYouLike' });
  type Source = Pick<QueueContext, 'name' | 'recommendation'>;
  const recommendationContext = (id: string, source: Source): QueueContext => ({
    type: 'online-music',
    ...source,
    id: `${provider}/card-${id}`,
  });
  const playTrack = (tracks: OnlineTrack[], index: number, source: Source) => {
    const songs = tracks.map(onlineTrackMetadata);
    void playSong({
      song: songs[index],
      index,
      playlist: songs,
      options: { restartIfCurrent: true, disableShuffle: true },
      context: { type: 'online-music', ...source, id: provider },
    }).catch((reason) => toast.error(errorMessage(reason)));
  };
  const play = (tracks: OnlineTrack[], context: QueueContext, mode: PlayMode = 'play') => {
    if (!tracks.length) return;
    const songs = tracks.map(onlineTrackMetadata);
    playCollection(songs, context, mode);
  };
  const collectionHighlight = (
    collection: OnlineRecommendationCollection,
  ): Highlight & { target: OnlineCardTarget } => {
    const playlist =
      collection.kind === 'playlist'
        ? collection.playlist
        : {
            id: 'card-' + collection.id,
            name: collection.name,
            cover: collection.tracks[0]?.cover ?? '',
            count: collection.tracks.length,
            owned: false,
          };
    const tracks = collection.kind === 'songs' ? collection.tracks : undefined;
    const playCard = (mode: PlayMode) =>
      collection.kind === 'playlist'
        ? onPlayPlaylist(playlist, mode)
        : play(
            collection.tracks,
            recommendationContext(collection.id, { name: playlist.name }),
            mode,
          );
    return {
      target: { provider, playlist, tracks, play: playCard },
      key: collection.kind === 'playlist' ? 'playlist:' + playlist.id : 'songs:' + collection.id,
      reason: t('online.madeForYou'),
      title: playlist.name,
      subtitle: tracks ? artistsOf(tracks) : (playlistArtists[playlist.id] ?? ''),
      cover: playlist.cover,
      open: (element) => onOpenPlaylist(playlist, element, tracks),
      play: playCard,
    };
  };
  const stationHighlight = (station: { id: string; name: string }, art: number): Highlight => ({
    key: `station:${station.id}`,
    reason: t('online.stations'),
    title: station.name,
    subtitle: '',
    cover: art,
    open: () => void playStation(station),
    play: () => void playStation(station),
    station: true,
  });
  const albumHighlight = (album: OnlineAlbum): Highlight => ({
    target: { provider, id: album.id, name: album.name },
    key: `album:${album.id}`,
    reason: t('online.newRelease'),
    title: album.name,
    subtitle: album.artists.map((artist) => artist.name).join(t('common.listSeparator')),
    cover: album.cover,
    open: (element) => openOnlineAlbum(provider, album, element),
    play: (mode) =>
      void playFetched(
        `album:${album.id}`,
        async () => sortAlbumSongs((await onlineMusicService.album(provider, album.id)).tracks),
        mode,
        { type: 'online_album', name: album.name, id: `${provider}/${album.id}` },
      ),
  });
  // Picks the most relevant item of each shelf in a fixed priority, then tops up from the
  // runners-up. Wait for every shelf on first load; subsequent refreshes keep the cards visible.
  const sources = [daily, fm, collections, releases, home, artists];
  const highlightsReady = sources.every((source) => source.ready);
  const highlights: Highlight[] = [];
  if (highlightsReady) {
    const add = (item: Highlight | undefined) => {
      if (item && highlights.length < 9 && !highlights.some((x) => x.key === item.key))
        highlights.push(item);
    };
    if (daily.items.length)
      add({
        ...collectionHighlight({
          kind: 'songs',
          id: 'daily',
          name: dailySongs.name,
          tracks: daily.items,
        }),
        key: 'daily',
        reason: dailySongs.name,
        title: t('online.todaysPlaylist'),
        play: (mode) => play(daily.items, recommendationContext('daily', dailySongs), mode),
      });
    // New releases already come from the artists in the user's playlists.
    releases.items.slice(0, 2).forEach((album) => add(albumHighlight(album)));
    home.items.slice(0, 3).forEach((section) => {
      const item = section.items[0];
      if (!item) return;
      const highlight =
        item.kind === 'album'
          ? albumHighlight(item.album)
          : item.kind === 'playlist'
            ? collectionHighlight(item)
            : collectionHighlight({
                kind: 'songs',
                id: `feed-${section.id}`,
                name: section.title,
                tracks: section.items.flatMap((entry) =>
                  entry.kind === 'song' ? [entry.track] : [],
                ),
              });
      add({ ...highlight, reason: section.title });
    });
    const [topCollection, ...otherCollections] = collections.items;
    if (topCollection) add(collectionHighlight(topCollection));
    const station = radioStations[provider][0];
    if (station) add({ ...stationHighlight(station, 0), subtitle: artistsOf(fm.items) });
    otherCollections.slice(0, 2).forEach((collection) => add(collectionHighlight(collection)));
  }
  return (
    <div className="online-recommendations">
      {(!highlightsReady || !!highlights.length) && (
        <section aria-labelledby="highlight-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="highlight-recommendations-title">{t('online.topPicks')}</h2>
            {headerActions?.(sources.some((source) => source.refreshing))}
          </header>
          {highlightsReady ? (
            <NearbyShelf layout="featured">
              <HorizontalShelf
                label={t('online.topPicks')}
                className="recommendation-feature-shelf"
                alignToCover
              >
                {highlights.map((item) => (
                  <HighlightCard
                    key={item.key}
                    item={item}
                    onMenu={(target, x, y) => setHighlightMenu({ item: target, x, y })}
                  />
                ))}
              </HorizontalShelf>
            </NearbyShelf>
          ) : (
            <div
              aria-label={t('online.loadingRecommendations')}
              aria-busy="true"
              className="recommendation-skeleton recommendation-feature-skeleton recommendation-feature-shelf"
            >
              {[0, 1, 2, 3].map((n) => (
                <span key={n} />
              ))}
            </div>
          )}
        </section>
      )}
      {afterHighlights}
      <SectionStatus {...home} empty={false} retry={() => void home.load()} />
      {home.items.map((section) => {
        const tracks = section.items.flatMap((item) => (item.kind === 'song' ? [item.track] : []));
        const cards = section.items.filter((item) => item.kind !== 'song');
        return (
          <section key={section.id} aria-label={section.title}>
            <header className="recommendation-heading">
              <h2>{section.title}</h2>
              {!!tracks.length && (
                <button
                  onClick={() =>
                    play(
                      tracks,
                      recommendationContext(`feed-${section.id}`, { name: section.title }),
                    )
                  }
                >
                  <IoPlay aria-hidden="true" />
                  {t('online.playAll')}
                </button>
              )}
            </header>
            {!!tracks.length && (
              <NearbyShelf layout="songs">
                <SongShelf
                  label={section.title}
                  subtitle="artist"
                  songs={tracks.map(onlineTrackMetadata)}
                  onPlay={(index) => playTrack(tracks, index, { name: section.title })}
                />
              </NearbyShelf>
            )}
            {!!cards.length && (
              <NearbyShelf>
                <HorizontalShelf
                  label={section.title}
                  className="recommendation-collection-shelf"
                  alignToCover
                >
                  {cards.map((item) =>
                    item.kind === 'album' ? (
                      <OnlineAlbumCard
                        key={`album:${item.album.id}`}
                        album={item.album}
                        provider={provider}
                        showArtists
                      />
                    ) : (
                      <CollectionCard
                        key={`playlist:${item.playlist.id}`}
                        target={{
                          provider,
                          playlist: item.playlist,
                          play: (mode) => onPlayPlaylist(item.playlist, mode),
                        }}
                        name={item.playlist.name}
                        cover={item.playlist.cover}
                        onOpen={(element) => onOpenPlaylist(item.playlist, element)}
                        onPlay={(mode) => onPlayPlaylist(item.playlist, mode)}
                      />
                    ),
                  )}
                </HorizontalShelf>
              </NearbyShelf>
            )}
          </section>
        );
      })}
      <section aria-labelledby="daily-recommendations-title">
        <header className="recommendation-heading">
          <h2 id="daily-recommendations-title">{dailySongs.name}</h2>
          <button
            disabled={!daily.items.length || daily.loading}
            onClick={() => play(daily.items, recommendationContext('daily', dailySongs))}
          >
            <IoPlay aria-hidden="true" />
            {t('online.playAll')}
          </button>
        </header>
        <SectionStatus {...daily} empty={!daily.items.length} retry={() => void daily.load()} />
        {!!daily.items.length && (
          <NearbyShelf layout="songs">
            <SongShelf
              label={dailySongs.name}
              subtitle="artist"
              songs={daily.items.map(onlineTrackMetadata)}
              onPlay={(index) => playTrack(daily.items, index, dailySongs)}
            />
          </NearbyShelf>
        )}
      </section>
      <section aria-labelledby="fm-recommendations-title">
        <header className="recommendation-heading">
          <h2 id="fm-recommendations-title">{guessYouLike.name}</h2>
          <RefreshButton
            label={t('online.refreshRecommendations')}
            refreshing={fm.refreshing}
            onClick={() => void fm.load()}
          >
            {t('online.refresh')}
          </RefreshButton>
        </header>
        <SectionStatus {...fm} empty={!fm.items.length} retry={() => void fm.load()} />
        {!!fm.items.length && (
          <NearbyShelf layout="songs">
            <SongShelf
              label={guessYouLike.name}
              subtitle="artist"
              songs={fm.items.map(onlineTrackMetadata)}
              onPlay={(index) => playTrack(fm.items, index, guessYouLike)}
            />
          </NearbyShelf>
        )}
      </section>
      {(collections.loading || !!collections.error || !!collections.items.length) && (
        <section aria-labelledby="playlist-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="playlist-recommendations-title">
              {provider === 'kugou' ? t('online.forYou') : t('online.recommendedPlaylists')}
            </h2>
          </header>
          <SectionStatus
            {...collections}
            empty={!collections.items.length}
            retry={() => void collections.load()}
          />
          {!!collections.items.length && (
            <NearbyShelf>
              <HorizontalShelf
                label={t('online.recommended')}
                className="recommendation-collection-shelf"
                alignToCover
              >
                {collections.items.map((collection) => {
                  const item = collectionHighlight(collection);
                  return (
                    <CollectionCard
                      key={item.key}
                      target={item.target}
                      name={item.title}
                      cover={String(item.cover)}
                      onOpen={item.open}
                      onPlay={item.play}
                    />
                  );
                })}
              </HorizontalShelf>
            </NearbyShelf>
          )}
        </section>
      )}
      <section aria-labelledby="station-recommendations-title">
        <header className="recommendation-heading">
          <h2 id="station-recommendations-title">{t('online.stations')}</h2>
        </header>
        <NearbyShelf>
          <HorizontalShelf
            label={t('online.stations')}
            className="recommendation-collection-shelf"
            alignToCover
          >
            {radioStations[provider].map((station, index) => (
              <StationCard
                key={station.id}
                item={stationHighlight(
                  station,
                  station.id === 'FAMILIAR' ? 2 : station.id === 'EXPLORE' ? 1 : index,
                )}
                busy={tuning === `station:${station.id}`}
                disabled={!!tuning}
                setHighlightMenu={setHighlightMenu}
              />
            ))}
          </HorizontalShelf>
        </NearbyShelf>
      </section>
      {/* Followed artists may have nothing recent, so an empty shelf is left out. */}
      {(releases.loading || !!releases.error || !!releases.items.length) && (
        <section aria-labelledby="release-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="release-recommendations-title">
              {releases.items.length > 0 ? (
                <SectionTitleButton onClick={() => openOnlineReleases(provider, accountId)}>
                  {t('online.newReleases')}
                </SectionTitleButton>
              ) : (
                t('online.newReleases')
              )}
            </h2>
          </header>
          <SectionStatus
            {...releases}
            empty={!releases.items.length}
            retry={() => void releases.load()}
          />
          {!!releases.items.length && (
            <NearbyShelf>
              <HorizontalShelf
                label={t('online.newReleases')}
                className="recommendation-collection-shelf"
                alignToCover
              >
                {releases.items.slice(0, SHELF_LIMIT).map((album) => (
                  <OnlineAlbumCard key={album.id} album={album} provider={provider} showArtists />
                ))}
              </HorizontalShelf>
            </NearbyShelf>
          )}
        </section>
      )}
      {(artists.loading || !!artists.error || !!artists.items.length) && (
        <section aria-labelledby="artist-recommendations-title">
          <header className="recommendation-heading">
            <h2 id="artist-recommendations-title">
              {artists.items.length > SHELF_LIMIT ? (
                <SectionTitleButton
                  onClick={() => openOnlineFollowedArtists(provider, accountId, artists.items)}
                >
                  {t('online.favoriteArtists')}
                </SectionTitleButton>
              ) : (
                t('online.favoriteArtists')
              )}
            </h2>
          </header>
          <SectionStatus
            {...artists}
            empty={!artists.items.length}
            retry={() => void artists.load()}
          />
          {!!artists.items.length && (
            <NearbyShelf>
              <HorizontalShelf
                label={t('online.favoriteArtists')}
                className="recommendation-collection-shelf"
                alignToCover
              >
                {artists.items.slice(0, SHELF_LIMIT).map((artist) => (
                  <OnlineArtistCard key={artist.id} artist={artist} provider={provider} framed />
                ))}
              </HorizontalShelf>
            </NearbyShelf>
          )}
        </section>
      )}
      {menu}
    </div>
  );
}
