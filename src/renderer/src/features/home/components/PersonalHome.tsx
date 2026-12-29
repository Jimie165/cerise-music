import { useTranslation } from 'react-i18next';
import {
  useCollectionActions,
  useHighlightMenu,
  artistsOf,
} from '@/features/online-music/useRecommendationActions';
import { openPersonalAlbum, useAlbumActions } from '@/features/home/components/useAlbumActions';
import type { ReactNode } from 'react';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import NearbyShelf from '@/components/common/NearbyShelf';
import RefreshButton from '@/components/common/RefreshButton';
import favoritesCover from '@/assets/favorites-cover.svg';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { libraryService } from '@/services/libraryService';
import { stationContext } from '@/utils/historyContext';
import {
  recommendationKey,
  recommendationSource,
  recommendationTitle,
} from '@/utils/recommendation';
import { openSongArtist } from '@/features/library/libraryNavigation';
import { openOnlineAlbum } from '@/features/online-music/onlineNavigation';
import OnlineAlbumCard from '@/features/online-music/OnlineAlbumCard';
import { recordRecommendationDecision } from '@/services/activityService';
import { useContext, useId } from 'react';
import type { SongMetadata } from '@/types';
import type { Selection } from '@/features/home/personalRecommendations';
import type { Release } from '@/features/home/personalCatalog';
import { HOME_ALGORITHM_VERSION, PersonalHomeContext } from '@/features/home/usePersonalHome';

import {
  HighlightCard,
  StationCard,
  CollectionCard,
  SHELF_LIMIT,
  type Highlight,
  type PlayMode,
} from '@/features/online-music/OnlineRecommendations';
import { personalCoverArt } from '@/features/home/personalCoverArt';
import CardPlayButton from '@/components/common/CardPlayButton';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import {
  FavoriteArtistCards,
  GridCards,
  type PersonalGrid,
  type SongGrid,
} from '@/features/home/components/PersonalDetail';
import { useOpenableFavoriteArtists } from '@/features/home/hooks/useOpenableFavoriteArtists';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { PersonalPlaylistTarget } from '@/features/online-music/OnlinePlaylistDetail';
import { rankExposedCards, releasePreview } from '@/features/home/personalRecommendations';
import SectionTitleButton from '@/components/common/SectionTitleButton';
import CoverImage from '@/components/common/CoverImage';
import SharedCover from '@/components/common/SharedCover';

const revealClass =
  'cover-reveal recommendation-cover-actions group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions';

function PersonalTallMixCard({
  historyTarget,
  name,
  cover,
  subtitle,
  onOpen,
  onPlay,
}: {
  historyTarget: string;
  name: string;
  cover: string;
  subtitle?: string;
  onOpen: (element: HTMLElement) => void;
  onPlay: (mode: PlayMode) => void;
}) {
  const { t } = useTranslation();
  const layoutId = useId();
  return (
    <article
      data-music-context-target
      data-history-target={historyTarget}
      className="personal-tall-card group"
    >
      <SharedCover layoutId={layoutId} data-shelf-cover className="personal-tall-cover">
        <CoverImage src={cover} className="size-full object-cover" />
        <button
          aria-label={t('common.openItem', { name })}
          onClick={(event) => onOpen(event.currentTarget)}
          className="absolute inset-0 z-1 cursor-pointer"
        />
        {subtitle && (
          <div className="personal-tall-footer">
            <p>{subtitle}</p>
          </div>
        )}
        <div className={revealClass}>
          <CardPlayButton
            variant="cover"
            className="bottom-14! left-3!"
            onClick={() => onPlay('play')}
          />
          <MusicContextMenu
            className="absolute bottom-14 right-3 z-10"
            variant="cover"
            tooltipText={t('player.more')}
            type="playlist"
            hideSelect
            onPlay={() => onPlay('play')}
            onShuffle={() => onPlay('shuffle')}
            onAddToQueue={() => onPlay('queue')}
            onAddToPlaylist={() => onPlay('add')}
          />
        </div>
      </SharedCover>
    </article>
  );
}

function Shelf({
  anchor,
  artistAnchor,
  open,
  title,
  children,
  featured = false,
  action,
}: {
  anchor?: SongMetadata;
  artistAnchor?: { song: SongMetadata; name: string; cover?: string };
  open?: () => void;
  title: string;
  children: ReactNode;
  featured?: boolean;
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section aria-label={title}>
      <header className="recommendation-heading">
        <h2 className={anchor || artistAnchor ? 'flex min-w-0 items-center gap-3.5' : undefined}>
          {anchor ? (
            <>
              <span
                aria-hidden="true"
                className="size-12.5 shrink-0 overflow-hidden rounded-cover-sm"
              >
                <CoverImage src={anchor.cover_path || anchor.online?.cover} thumbnail={128} />
              </span>
              <SectionTitleButton
                className="leading-6"
                caption={t('home.moreLikeThis')}
                onClick={() => openPersonalAlbum(anchor)}
              >
                {anchor.album}
              </SectionTitleButton>
            </>
          ) : artistAnchor ? (
            <>
              <span aria-hidden="true" className="size-12.5 shrink-0 overflow-hidden rounded-full">
                <CoverImage src={artistAnchor.cover} fallback="artist" thumbnail={128} />
              </span>
              <SectionTitleButton
                className="leading-6"
                caption={t('home.similarArtists')}
                onClick={() => openSongArtist(artistAnchor.song)}
              >
                {artistAnchor.name}
              </SectionTitleButton>
            </>
          ) : open ? (
            <SectionTitleButton onClick={open}>{title}</SectionTitleButton>
          ) : (
            title
          )}
        </h2>
        {action}
      </header>
      <NearbyShelf layout={featured ? 'featured' : 'cards'}>
        <HorizontalShelf
          label={title}
          className={featured ? 'recommendation-feature-shelf' : 'recommendation-collection-shelf'}
          alignToCover
        >
          {children}
        </HorizontalShelf>
      </NearbyShelf>
    </section>
  );
}

function FavoriteArtistShelf() {
  const artists = useOpenableFavoriteArtists();
  const openAll = () =>
    useNavigationStore.getState().push({
      type: 'personal_grid',
      data: { kind: 'favoriteArtists' } satisfies PersonalGrid,
    });
  return (
    !!artists.length && (
      <Shelf
        title={recommendationTitle({ kind: 'favoriteArtists' })}
        open={artists.length > SHELF_LIMIT ? openAll : undefined}
      >
        <FavoriteArtistCards artists={artists.slice(0, SHELF_LIMIT)} />
      </Shelf>
    )
  );
}

export default function PersonalHome({ recent, empty }: { recent: ReactNode; empty: ReactNode }) {
  const { t } = useTranslation();
  const home = useContext(PersonalHomeContext);
  const action = useCollectionActions();
  const { menu, setHighlightMenu } = useHighlightMenu();
  const { playAlbum } = useAlbumActions();
  const hasFavorites = useLibraryStore((s) => s.favoriteSet.size > 0);
  // Shelves size their covers by this container.
  if (!home) return <div className="online-recommendations">{recent}</div>;
  const { feed, loading, refresh, error, rememberDecision } = home;
  const picks = feed?.picks;
  const refreshButton = (
    <RefreshButton
      label={t('online.refreshRecommendations')}
      refreshing={loading}
      onClick={refresh}
    />
  );
  const status = error && (
    <output className="recommendation-status">
      {error}
      <button onClick={refresh}>{t('common.retry')}</button>
    </output>
  );
  if (!feed || !picks?.personalMix.songs.length)
    return (
      <div className="online-recommendations">
        {loading && (
          <div
            aria-label={t('online.loadingRecommendations')}
            aria-busy="true"
            className="recommendation-skeleton recommendation-feature-skeleton recommendation-feature-shelf"
          >
            {[1, 2, 3, 4].map((n) => (
              <span key={n} />
            ))}
          </div>
        )}
        {status}
        {!loading && !error && (
          <div className="recommendation-status">
            {t('home.noRecommendations')}
            {refreshButton}
          </div>
        )}
        {loading ? (
          recent
        ) : (
          <>
            <FavoriteArtistShelf />
            {empty}
          </>
        )}
      </div>
    );
  const {
    artistStations,
    stations,
    dailyMixes,
    mixes,
    moods,
    shelves,
    similarArtistShelves,
    memories,
  } = picks;
  const { releases, cutoff, seeds } = feed;

  const push = useNavigationStore.getState().push;
  function decision(item: Selection) {
    const { kind } = item.recommendation;
    const id = crypto.randomUUID();
    rememberDecision(id, item);
    void recordRecommendationDecision({
      decision_id: id,
      surface: 'home',
      recommendation_kind: kind,
      generated_at: cutoff,
      data_cutoff: cutoff,
      algorithm_version: HOME_ALGORITHM_VERSION,
      feature_version: '2',
      configuration_version: '2',
      exploration: kind === 'discoveryRadio' || kind === 'discoveryMix',
      seeds,
      candidates: item.songs.map((s, i) => {
        const info = s.path ? item.meta?.[s.path] : undefined;
        return {
          entity_ref: s.path!,
          retrieval_source: info?.source ?? s.online?.provider ?? 'library',
          rank: i + 1,
          score: info ? info.score : null,
          selected: true,
        };
      }),
    }).catch(console.error);

    return id;
  }
  function play(item: Selection, mode: PlayMode = 'play', cover?: string) {
    action(
      item.songs,
      {
        type: 'recommendation',
        id: mode === 'add' ? undefined : decision(item),
        ...recommendationSource(item.recommendation),
        ...(cover && { cover }),
      },
      mode,
    );
  }
  function collection(
    item: Selection,
    index = 0,
    reason: string = t('online.madeForYou'),
  ): Highlight {
    const { recommendation, songs } = item;
    const title = recommendationTitle(recommendation);
    const squareCover = item.cover || personalCoverArt(recommendation, 'square', index);
    const portraitCover = item.cover || personalCoverArt(recommendation, 'portrait', index);
    return {
      key: 'mix:' + recommendationKey(recommendation),
      title,
      cover: portraitCover,
      reason,
      subtitle: artistsOf(songs),
      play: (mode) => play(item, mode, squareCover),
      open: (element) => {
        const source = getCoverTransitionSource(element);
        const id = decision(item);
        push({
          type: 'personal_playlist',
          data: {
            id,
            ...recommendationSource(recommendation),
            songs,
            playlist: { id, name: title, cover: squareCover, count: songs.length, owned: false },
          } satisfies PersonalPlaylistTarget,
          transitionSource: source?.images?.length ? source : undefined,
        });
      },
    };
  }
  function station(item: Selection, i: number, continuous = false, reason?: string): Highlight {
    const { recommendation } = item;
    const start = () => {
      const context = stationContext(
        recommendationSource(recommendation),
        {
          art: i % 3,
          portraits: item.portraits,
          artist: item.lead?.key,
          mode: !continuous
            ? undefined
            : i === 0
              ? 'personal'
              : recommendation.kind === 'discoveryRadio'
                ? 'discovery'
                : 'artist',
        },
        item.songs.length,
        decision(item),
      );
      if (context.radio) usePlayerStore.getState().setRepeatState('off');
      action(item.songs, context, 'play');
    };
    return {
      key: 'station:' + recommendationKey(recommendation),
      title: recommendationTitle(recommendation),
      reason:
        reason ??
        (recommendation.kind === 'artistRadio'
          ? t('home.featuring', { name: recommendation.name })
          : t('online.madeForYou')),
      cover: i % 3,
      portraits: item.portraits,
      subtitle: '',
      station: true,
      open: start,
      play: start,
    };
  }
  const { ignored } = picks;
  const releaseKey = ({ provider, album }: Pick<Release, 'provider' | 'album'>) =>
    provider + ':album:' + album.id;
  const preview = rankExposedCards(releasePreview(releases, SHELF_LIMIT), ignored, releaseKey);
  const releaseCard = ({ album, provider }: Release): Highlight => ({
    target: { provider, id: album.id, name: album.name },
    key: releaseKey({ provider, album }),
    title: album.name,
    reason: t('online.newRelease'),
    cover: album.cover,
    subtitle: album.artists.map((a) => a.name).join(t('common.listSeparator')),
    open: (el) => openOnlineAlbum(provider, album, el),
    play: (mode) => void playAlbum(album.name, '', { provider, id: album.id }, mode),
  });
  const similarStations = [
    ...artistStations.filter((s) => s.portraits),
    ...artistStations.filter((s) => !s.portraits),
  ];
  const mixOnly = mixes.filter((m) => !moods.includes(m));
  const stationIndex = (item: Selection) => {
    const key = recommendationKey(item.recommendation);
    return stations.findIndex((s) => recommendationKey(s.recommendation) === key);
  };
  const highlights: Highlight[] = [];
  if (stations[0]) highlights.push(station(stations[0], 0, true, t('online.madeForYou')));
  if (similarStations[0])
    highlights.push(station(similarStations[0], stationIndex(similarStations[0]), true));
  if (preview[0]) highlights.push(releaseCard(preview[0]));
  if (mixOnly[0]) highlights.push(collection(mixOnly[0], 0, t('online.madeForYou')));
  if (moods[0]) highlights.push(collection(moods[0], 0, t('home.moodPick')));
  if (similarStations[1])
    highlights.push(station(similarStations[1], stationIndex(similarStations[1]), true));
  if (mixOnly[1]) highlights.push(collection(mixOnly[1], 1, t('online.madeForYou')));
  else if (stations[1])
    highlights.push(station(stations[1], 1, true, t('recommendations.discoveryRadio')));
  if (preview[1]) highlights.push(releaseCard(preview[1]));
  if (hasFavorites) {
    highlights.push({
      key: 'playlist:favorites',
      title: t('common.favoriteSongs'),
      reason: t('home.madeByYou'),
      cover: favoritesCover,
      subtitle: t('home.favoritesInfo'),
      open: (element) => {
        const source = getCoverTransitionSource(element);
        push({
          type: 'playlist_detail',
          data: { id: 'favorites', name: t('common.favoriteSongs') },
          transitionSource: source?.images?.length ? source : undefined,
        });
      },
      play: (mode) => {
        void libraryService
          .getFavorites()
          .then((songs) => {
            if (songs.length)
              action(
                songs,
                { type: 'playlist_detail', id: 'favorites', name: t('common.favoriteSongs') },
                mode,
              );
          })
          .catch(console.error);
      },
    });
  }
  const similar = shelves.filter((s) => s.category === 'similar');
  const recommended = shelves.find((s) => s.category === 'recommended');
  const likedAlbums = shelves.find((s) => s.category === 'liked_albums');
  const decades = shelves.filter((s) => s.category === 'decade');
  const albumRow = (s?: Selection & { anchor?: SongMetadata }) =>
    s && row({ ...s, kind: 'albums' }, s.anchor);
  const artistRow = (s?: Selection & { anchor: SongMetadata }) => {
    if (!s) return undefined;
    const anchor = s.anchor;
    const anchorName = anchor.online?.artists?.[0]?.name || anchor.artist;
    const anchorCover =
      (anchor.path ? feed.artistSources?.[anchor.path]?.cover : undefined) || s.cover;
    return row(
      {
        kind: 'artists',
        recommendation: s.recommendation,
        songs: s.songs,
        artistSources: feed.artistSources,
      },
      undefined,
      { song: anchor, name: anchorName, cover: anchorCover },
    );
  };
  const grid = (data: PersonalGrid) => () => push({ type: 'personal_grid', data });
  function row(
    data: SongGrid,
    anchor?: SongMetadata,
    artistAnchor?: { song: SongMetadata; name: string; cover?: string },
  ) {
    const songs = rankExposedCards(data.songs, ignored, (song) =>
      data.kind === 'albums'
        ? 'album:' + song.path
        : 'artist:' + (song.online?.artists?.[0]?.name || song.artist),
    );
    const open =
      !anchor && !artistAnchor && songs.length > SHELF_LIMIT ? grid({ ...data, songs }) : undefined;
    return (
      <Shelf
        key={recommendationKey(data.recommendation)}
        title={recommendationTitle(data.recommendation)}
        anchor={anchor}
        artistAnchor={artistAnchor}
        open={open}
      >
        <GridCards grid={{ ...data, songs: songs.slice(0, SHELF_LIMIT) }} />
      </Shelf>
    );
  }
  function collections(title: string, list: Selection[], tall = true) {
    return (
      list.length > 0 && (
        <Shelf title={title} featured={tall}>
          {rankExposedCards(list, ignored, (m) => 'mix:' + recommendationKey(m.recommendation)).map(
            (m, index) => {
              const item = collection(m, index);
              return tall ? (
                <PersonalTallMixCard
                  key={item.key}
                  historyTarget={item.key}
                  name={item.title}
                  cover={String(item.cover)}
                  subtitle={item.subtitle}
                  onOpen={item.open}
                  onPlay={item.play}
                />
              ) : (
                <CollectionCard
                  key={item.key}
                  historyTarget={item.key}
                  name={item.title}
                  cover={m.cover || personalCoverArt(m.recommendation, 'square', index)}
                  subtitle={item.subtitle}
                  onOpen={item.open}
                  onPlay={item.play}
                />
              );
            },
          )}
        </Shelf>
      )
    );
  }
  return (
    <div className="online-recommendations">
      <Shelf title={t('home.topPicks')} featured action={refreshButton}>
        {rankExposedCards(highlights, ignored, (item) => item.key).map((item) => (
          <HighlightCard
            key={item.key}
            item={item}
            onMenu={(target, x, y) => setHighlightMenu({ item: target, x, y })}
          />
        ))}
      </Shelf>
      {recent}
      {status}
      {collections(t('home.topMixes'), dailyMixes, false)}
      {albumRow(recommended)}
      {albumRow(likedAlbums)}
      {artistRow(similarArtistShelves[0])}
      {stations.length > 0 && (
        <Shelf title={t('home.stations')}>
          {rankExposedCards(
            stations.map((m, i) => station(m, i, true)),
            ignored,
            (item) => item.key,
          ).map((item) => (
            <StationCard key={item.key} item={item} setHighlightMenu={setHighlightMenu} />
          ))}
        </Shelf>
      )}
      {albumRow(similar[0])}
      {collections(
        t('home.playlists'),
        mixes.filter((m) => !moods.includes(m)),
      )}
      {!!releases.length && (
        <Shelf
          title={t('online.newReleases')}
          open={
            releases.length > SHELF_LIMIT ? grid({ kind: 'releases', items: releases }) : undefined
          }
        >
          {preview.map((r) => (
            <OnlineAlbumCard
              key={r.provider + r.album.id}
              provider={r.provider}
              album={r.album}
              showArtists
            />
          ))}
        </Shelf>
      )}
      {artistRow(similarArtistShelves[1])}
      {albumRow(similar[1])}
      {collections(t('home.moods'), moods, false)}
      {albumRow(decades[0])}
      {albumRow(similar[2])}
      {albumRow(similar[3])}
      <FavoriteArtistShelf />
      {collections(t('home.memories'), memories)}
      {menu}
    </div>
  );
}
