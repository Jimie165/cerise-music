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
import { openOnlineAlbum, openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import OnlineAlbumCard from '@/features/online-music/OnlineAlbumCard';
import { recordRecommendationDecision } from '@/services/activityService';
import { useContext, useId } from 'react';
import type { SongMetadata } from '@/types';
import type { Selection } from '@/features/home/personalRecommendations';
import type { Release } from '@/features/home/personalCatalog';
import { PersonalHomeContext } from '@/features/home/usePersonalHome';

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
import { GridCards, type PersonalGrid } from '@/features/home/components/PersonalDetail';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { PersonalPlaylistTarget } from '@/features/online-music/OnlinePlaylistDetail';
import { releasePreview } from '@/features/home/personalRecommendations';
import SectionChevron from '@/components/common/SectionChevron';
import CoverImage from '@/components/common/CoverImage';
import SharedCover from '@/components/common/SharedCover';

const revealClass =
  'cover-reveal recommendation-cover-actions group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions';

function PersonalTallMixCard({
  name,
  cover,
  subtitle,
  onOpen,
  onPlay,
}: {
  name: string;
  cover: string;
  subtitle?: string;
  onOpen: (element: HTMLElement) => void;
  onPlay: (mode: PlayMode) => void;
}) {
  const layoutId = useId();
  return (
    <article data-music-context-target className="personal-tall-card group">
      <SharedCover layoutId={layoutId} data-shelf-cover className="personal-tall-cover">
        <CoverImage src={cover} className="size-full object-cover" />
        <button
          aria-label={`打开${name}`}
          onClick={(event) => onOpen(event.currentTarget)}
          className="absolute inset-0 z-1"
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
            tooltipText="更多"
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

function ShelfTitle({ title, open }: { title: string; open?: (element: HTMLElement) => void }) {
  return open ? (
    <button
      type="button"
      className="recommendation-heading-link"
      onClick={(e) => open(e.currentTarget)}
    >
      <span>{title}</span>
      <SectionChevron />
    </button>
  ) : (
    title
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
  const openArtistAnchor = () => {
    if (!artistAnchor) return;
    if (artistAnchor.song.online) void openOnlineTrackDetail(artistAnchor.song.online, 'artist');
    else
      useNavigationStore.getState().push({
        type: 'artist_detail',
        data: { name: artistAnchor.name, cover: artistAnchor.cover },
      });
  };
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
              <button
                type="button"
                className="min-w-0 text-left"
                onClick={() => openPersonalAlbum(anchor)}
              >
                <span className="block text-[15px] leading-5 font-normal tracking-normal text-on-surface-variant">
                  更多相似作品
                </span>
                <span className="recommendation-heading-link leading-6">
                  <span className="truncate">{anchor.album}</span>
                  <SectionChevron />
                </span>
              </button>
            </>
          ) : artistAnchor ? (
            <>
              <span aria-hidden="true" className="size-12.5 shrink-0 overflow-hidden rounded-full">
                <CoverImage src={artistAnchor.cover} fallback="artist" thumbnail={128} />
              </span>
              <button type="button" className="min-w-0 text-left" onClick={openArtistAnchor}>
                <span className="block text-[15px] leading-5 font-normal tracking-normal text-on-surface-variant">
                  更多相似艺人
                </span>
                <span className="recommendation-heading-link leading-6">
                  <span className="truncate">{artistAnchor.name}</span>
                  <SectionChevron />
                </span>
              </button>
            </>
          ) : (
            <ShelfTitle title={title} open={open} />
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

export default function PersonalHome({ recent, empty }: { recent: ReactNode; empty: ReactNode }) {
  const home = useContext(PersonalHomeContext);
  const action = useCollectionActions();
  const { menu, setHighlightMenu } = useHighlightMenu();
  const { playAlbum } = useAlbumActions();
  const hasFavorites = useLibraryStore((s) => s.favoriteSet.size > 0);
  if (!home) return recent;
  const { feed, loading, refresh, error } = home;
  const picks = feed?.picks;
  const refreshButton = <RefreshButton label="换一批推荐" refreshing={loading} onClick={refresh} />;
  const status = error && (
    <output className="recommendation-status">
      {error}
      <button onClick={refresh}>重试</button>
    </output>
  );
  if (!feed || !picks?.personalMix.songs.length)
    return (
      <div className="online-recommendations">
        {loading && (
          <div
            aria-label="正在加载推荐"
            aria-busy="true"
            className="recommendation-skeleton recommendation-feature-skeleton"
          >
            {[1, 2, 3, 4].map((n) => (
              <span key={n} />
            ))}
          </div>
        )}
        {status}
        {!loading && !error && (
          <div className="recommendation-status">
            添加音乐、收藏歌曲或播放几首歌后，主页会为你生成推荐。{refreshButton}
          </div>
        )}
        {loading ? recent : empty}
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
    artists,
    memories,
  } = picks;
  const { releases, cutoff, seeds } = feed;

  const push = useNavigationStore.getState().push;
  function decision(item: Selection) {
    const id = crypto.randomUUID();
    void recordRecommendationDecision({
      decision_id: id,
      surface: 'home',
      generated_at: cutoff,
      data_cutoff: cutoff,
      algorithm_version: 'home-2-hybrid-mmr',
      feature_version: '2',
      configuration_version: '2',
      exploration: item.title === '探索电台' || item.title === '音乐新发现',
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
        name: item.title,
        ...(cover && { cover }),
      },
      mode,
    );
  }
  function collection(item: Selection, index = 0, reason = '专属推荐'): Highlight {
    const { title, songs } = item;
    const squareCover = item.cover || personalCoverArt(title, 'square', index);
    const portraitCover = item.cover || personalCoverArt(title, 'portrait', index);
    return {
      key: 'mix:' + title,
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
            name: title,
            songs,
            playlist: { id, name: title, cover: squareCover, count: songs.length, owned: false },
          } satisfies PersonalPlaylistTarget,
          transitionSource: source?.images?.length ? source : undefined,
        });
      },
    };
  }
  function station(item: Selection, i: number, continuous = false, reason?: string): Highlight {
    const start = () => {
      const context = stationContext(
        item.title,
        {
          art: i % 3,
          portraits: item.portraits,
          mode: !continuous
            ? undefined
            : i === 0
              ? 'personal'
              : item.title === '探索电台'
                ? 'discovery'
                : 'artist',
        },
        item.songs.length,
        decision(item),
      );
      if (context.radio) usePlayerStore.getState().setRepeatState('off');
      action(item.songs, context, 'play');
    };
    const artistPrefix = item.title.replace(/与类似艺人$|电台$/, '').trim();
    return {
      key: 'station:' + item.title,
      title: item.title,
      reason:
        reason ??
        (item.title.endsWith('与类似艺人') && artistPrefix
          ? `${artistPrefix}参与的作品`
          : '专属推荐'),
      cover: i % 3,
      portraits: item.portraits,
      subtitle: '',
      station: true,
      open: start,
      play: start,
    };
  }
  const preview = releasePreview(releases, SHELF_LIMIT);
  const releaseCard = ({ album, provider }: Release): Highlight => ({
    key: provider + album.id,
    title: album.name,
    reason: '最新发行',
    cover: album.cover,
    subtitle: album.artists.map((a) => a.name).join('、'),
    open: (el) => openOnlineAlbum(provider, album, el),
    play: (mode) => void playAlbum(album.name, '', { provider, id: album.id }, mode),
  });
  const similarStations = [
    ...artistStations.filter((s) => s.portraits),
    ...artistStations.filter((s) => !s.portraits),
  ];
  const mixOnly = mixes.filter((m) => !moods.includes(m));
  const highlights: Highlight[] = [];
  if (stations[0]) highlights.push(station(stations[0], 0, true, '专属推荐'));
  if (similarStations[0])
    highlights.push(
      station(
        similarStations[0],
        stations.findIndex((s) => s.title === similarStations[0].title),
        true,
      ),
    );
  if (preview[0]) highlights.push(releaseCard(preview[0]));
  if (mixOnly[0]) highlights.push(collection(mixOnly[0], 0, '专属推荐'));
  if (moods[0]) highlights.push(collection(moods[0], 0, '专属心情好歌'));
  if (similarStations[1])
    highlights.push(
      station(
        similarStations[1],
        stations.findIndex((s) => s.title === similarStations[1].title),
        true,
      ),
    );
  if (mixOnly[1]) highlights.push(collection(mixOnly[1], 1, '专属推荐'));
  else if (stations[1]) highlights.push(station(stations[1], 1, true, '探索电台'));
  if (preview[1]) highlights.push(releaseCard(preview[1]));
  if (hasFavorites) {
    highlights.push({
      key: 'playlist:favorites',
      title: '喜爱歌曲',
      reason: '由你制作',
      cover: favoritesCover,
      subtitle: '你标记为喜爱的全部歌曲',
      open: (element) => {
        const source = getCoverTransitionSource(element);
        push({
          type: 'playlist_detail',
          data: { id: 'favorites', name: '喜爱歌曲' },
          transitionSource: source?.images?.length ? source : undefined,
        });
      },
      play: (mode) => {
        void libraryService
          .getFavorites()
          .then((songs) => {
            if (songs.length)
              action(songs, { type: 'playlist_detail', id: 'favorites', name: '喜爱歌曲' }, mode);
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
  const artistRow = (s?: Selection & { anchor?: SongMetadata }) => {
    if (!s) return undefined;
    const anchor = s.anchor;
    const anchorName = anchor
      ? anchor.online?.artists?.[0]?.name || anchor.artist
      : s.title.replace(/^更多相似艺人 · /, '');
    const anchorCover =
      (anchor?.path ? feed.artistSources?.[anchor.path]?.cover : undefined) || s.cover;
    return row(
      {
        kind: 'artists',
        title: s.title,
        songs: s.songs,
        artistSources: feed.artistSources,
      },
      undefined,
      anchor ? { song: anchor, name: anchorName, cover: anchorCover } : undefined,
    );
  };
  const grid = (data: PersonalGrid) => () => push({ type: 'personal_grid', data });
  function row(
    data: Exclude<PersonalGrid, { kind: 'releases' }>,
    anchor?: SongMetadata,
    artistAnchor?: { song: SongMetadata; name: string; cover?: string },
  ) {
    const open =
      !anchor && !artistAnchor && data.songs.length > SHELF_LIMIT ? grid(data) : undefined;
    return (
      <Shelf
        key={data.title}
        title={data.title}
        anchor={anchor}
        artistAnchor={artistAnchor}
        open={open}
      >
        <GridCards grid={{ ...data, songs: data.songs.slice(0, SHELF_LIMIT) }} />
      </Shelf>
    );
  }
  function collections(title: string, list: Selection[], tall = true) {
    return (
      list.length > 0 && (
        <Shelf title={title} featured={tall}>
          {list.map((m, index) => {
            const item = collection(m, index);
            return tall ? (
              <PersonalTallMixCard
                key={item.key}
                name={item.title}
                cover={String(item.cover)}
                subtitle={item.subtitle}
                onOpen={item.open}
                onPlay={item.play}
              />
            ) : (
              <CollectionCard
                key={item.key}
                name={item.title}
                cover={m.cover || personalCoverArt(item.title, 'square', index)}
                subtitle={item.subtitle}
                onOpen={item.open}
                onPlay={item.play}
              />
            );
          })}
        </Shelf>
      )
    );
  }
  return (
    <div className="online-recommendations">
      <Shelf title="专属精选推荐" featured action={refreshButton}>
        {highlights.map((item) => (
          <HighlightCard
            key={item.key}
            item={item}
            onMenu={(target, x, y) => setHighlightMenu({ item: target, x, y })}
          />
        ))}
      </Shelf>
      {recent}
      {status}
      {collections('你的热门合辑', dailyMixes, false)}
      {albumRow(recommended)}
      {albumRow(likedAlbums)}
      {artistRow(similarArtistShelves[0])}
      <Shelf title="专属电台推荐">
        {stations.map((m, i) => (
          <StationCard
            key={m.title}
            item={station(m, i, true)}
            setHighlightMenu={setHighlightMenu}
          />
        ))}
      </Shelf>
      {albumRow(similar[0])}
      {collections(
        '专属推荐歌单',
        mixes.filter((m) => !moods.includes(m)),
      )}
      {!!releases.length && (
        <Shelf
          title="最新发行"
          open={
            releases.length > SHELF_LIMIT
              ? grid({ kind: 'releases', title: '最新发行', items: releases })
              : undefined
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
      {collections('心情主场', moods, false)}
      {albumRow(decades[0])}
      {albumRow(similar[2])}
      {albumRow(similar[3])}
      {!!artists.length &&
        row({
          kind: 'artists',
          title: '喜爱的艺人',
          songs: artists,
          artistSources: feed.artistSources,
        })}
      {collections('音乐回忆：你的热门音乐', memories)}
      {menu}
    </div>
  );
}
