import { useTranslation } from 'react-i18next';
import { activityRecorder } from '@/services/activityService';
import { useState, useEffect, useMemo, useRef } from 'react';
import clsx from 'clsx';
import type { SongMetadata } from '@/types';
import { useLibraryStore } from '@/store/useLibraryStore';
import { libraryService } from '@/services/libraryService';
import PageContainer from '@/components/layout/PageContainer';
import { openGroupedArtist } from '@/features/library/libraryNavigation';
import { type ArtistData } from '@/features/library/utils/grouping';
import { type AlbumData } from '@/features/library/components/AlbumGridView';
import CoverImage from '@/components/common/CoverImage';
import SharedCover from '@/components/common/SharedCover';
import CardPlayButton from '@/components/common/CardPlayButton';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import SongShelf from '@/components/common/SongShelf';
import { IoSearch, IoClose } from 'react-icons/io5';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useDialogStore } from '@/store/useDialogStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { buildAlbums } from '@/features/library/utils/grouping';
import OnlineSearchResults from '@/features/online-music/OnlineSearchResults';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import SearchSourceSwitch from '@/features/search/SearchSourceSwitch';
import ArtistPortrait from '@/features/library/components/ArtistPortrait';
import RecentSearches from '@/features/search/RecentSearches';
import { rememberSearchSong, useSearchHistory } from '@/features/search/useSearchHistory';
import { historyService, type SearchInteraction } from '@/services/historyService';
import type { QueueContext } from '@/utils/historyContext';
import { albumRecentItem } from '@/utils/musicItemUtils';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import { artistRecentItem } from '@/utils/recentCollections';
import '@/features/search/SearchResults.css';

type TopSearchItem =
  | { kind: 'artist'; artist: ArtistData }
  | { kind: 'album'; album: AlbumData }
  | { kind: 'song'; song: SongMetadata; index: number };

export default function SearchPage() {
  const { t } = useTranslation();
  const query = useNavigationStore((state) => state.searchQuery);
  const setSearchQuery = useNavigationStore((state) => state.setSearchQuery);
  const libraryVersion = useLibraryStore((s) => s.libraryVersion);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const provider = useOnlineMusicSettings((state) => state.provider);
  const searchSource = useNavigationStore((state) => state.searchSource);
  const online = onlineEnabled && searchSource === 'online';
  const [onlineQuery, setOnlineQuery] = useState(query.trim());
  const inputRef = useRef<HTMLInputElement>(null);
  const updateQuery = (value: string): void => {
    setSearchQuery(value);
    useSelectionStore.getState().clearSelection();
  };
  useEffect(() => {
    const focusSearch = () => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    };
    focusSearch();
    window.addEventListener('focus-search', focusSearch);
    return () => window.removeEventListener('focus-search', focusSearch);
  }, []);
  const [results, setResults] = useState<SongMetadata[]>([]);
  const [completedQuery, setCompletedQuery] = useState<string | null>(null);
  const loading = Boolean(query.trim()) && completedQuery !== query;
  const [error, setError] = useState(false);

  const { playSong, playList } = usePlaybackActions();
  const push = useNavigationStore((state) => state.push);
  const openEditAlbum = useDialogStore((state) => state.openEditAlbum);

  useEffect(() => {
    if (!online) return;
    const timer = setTimeout(() => setOnlineQuery(query.trim()), 400);
    return () => clearTimeout(timer);
  }, [online, query]);

  // A library refresh updates results without creating another search interaction.
  const searchRecorded = useRef(false);
  useEffect(() => {
    searchRecorded.current = false;
  }, [query, online]);

  useEffect(() => {
    if (online) return;
    let isCancelled = false;

    const performSearch = async (): Promise<void> => {
      if (!query.trim()) {
        setResults([]);
        setError(false);
        setCompletedQuery(query);
        return;
      }

      setError(false);

      const record = searchRecorded.current ? null : await activityRecorder();
      if (isCancelled) return;
      try {
        const songs = await libraryService.search(query);
        if (!isCancelled && record)
          void record('search', {
            search_id: crypto.randomUUID(),
            query: query.trim(),
            scope: 'local',
            status: 'success',
            result_count: songs.length,
          }).catch(console.error);
        if (!isCancelled) {
          setResults(songs);
        }
      } catch (err) {
        if (!isCancelled) {
          console.error('Search failed:', err);
          if (record)
            void record('search', {
              search_id: crypto.randomUUID(),
              query: query.trim(),
              scope: 'local',
              status: 'error',
              message: String(err),
            }).catch(console.error);
          setError(true);
        }
      } finally {
        if (!isCancelled) {
          searchRecorded.current = true;
          setCompletedQuery(query);
        }
      }
    };

    const timer = setTimeout(() => {
      void performSearch().catch(console.error);
    }, 250);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [query, online, libraryVersion]);

  const { matchingArtists, matchingAlbums, matchingSongs } = useMemo(() => {
    const lowerQuery = query.toLowerCase();
    const artistMap = new Map<string, SongMetadata[]>();
    const matchedSongs: SongMetadata[] = [];

    results.forEach((song) => {
      const matchTitle = song.title && song.title.toLowerCase().includes(lowerQuery);
      const matchArtist = song.artist && song.artist.toLowerCase().includes(lowerQuery);
      const matchAlbum = song.album && song.album.toLowerCase().includes(lowerQuery);

      if (matchTitle || matchArtist || matchAlbum) {
        matchedSongs.push(song);
      }

      if (song.artist) {
        const artistKey = song.artist;
        if (!artistMap.has(artistKey)) artistMap.set(artistKey, []);
        artistMap.get(artistKey)?.push(song);
      }
    });

    const finalArtists: ArtistData[] = [];
    for (const [name, songs] of artistMap.entries()) {
      if (name.toLowerCase().includes(lowerQuery)) {
        const albums = new Set(songs.map((s) => s.album).filter(Boolean));
        finalArtists.push({
          name,
          cover: songs.find((s) => s.cover_path)?.cover_path || null,
          count: songs.length,
          albumCount: albums.size,
          songs,
        });
      }
    }

    const finalAlbums: AlbumData[] = buildAlbums(results, 'name').filter((album) =>
      album.name.toLowerCase().includes(lowerQuery),
    );

    return {
      matchingArtists: finalArtists,
      matchingAlbums: finalAlbums,
      matchingSongs: matchedSongs,
    };
  }, [results, query]);

  /** Records a click on a result and returns the queue context that links later plays to it. */
  const searchContext = async (
    action: SearchInteraction['action'],
    targetRef: string,
    position: number | null,
  ): Promise<QueueContext> => {
    const searchInteractionId = await historyService
      .recordSearch({
        query: query.trim(),
        scope: 'local',
        action,
        target_ref: targetRef,
        position,
        result_count: results.length,
      })
      .catch((recordError: unknown) => {
        console.error('Failed to record search interaction', recordError);
        return null;
      });
    return { type: 'search', name: t('common.search'), searchInteractionId };
  };

  const handlePlay = async (
    song: SongMetadata,
    index: number,
    options?: { restartIfCurrent?: boolean },
  ): Promise<void> => {
    rememberSearchSong(song);
    await playSong({
      song,
      index,
      playlist: matchingSongs,
      options,
      context: await searchContext('play', `song:${song.id ?? song.path}`, index),
    });
  };

  const playGroup = async (kind: 'artist' | 'album', name: string, songs: SongMetadata[]) => {
    if (songs.length === 0) return;
    const entity =
      kind === 'artist'
        ? matchingArtists.find((item) => item.name === name)
        : matchingAlbums.find((item) => item.name === name && item.artist === songs[0].artist);
    if (entity) rememberGroup(kind, entity);
    await playList({
      songs,
      options: {
        recentItem:
          kind === 'artist'
            ? artistRecentItem(name, songs, entity?.cover)
            : entity && 'artist' in entity
              ? albumRecentItem(name, entity.artist, songs, entity.cover_path)
              : undefined,
      },
      context: { ...(await searchContext('play', `${kind}:${name}`, null)), name },
    });
  };

  const rememberGroup = (kind: 'artist' | 'album', entity: ArtistData | AlbumData) =>
    useSearchHistory.getState().remember({
      kind,
      source: 'local',
      name: entity.name,
      artist: 'artist' in entity ? entity.artist : '',
      cover: entity.cover,
    });

  const openArtist = (artist: ArtistData): void => {
    rememberGroup('artist', artist);
    void searchContext('open_detail', `artist:${artist.name}`, null);
    openGroupedArtist(artist.songs, artist);
  };
  const openAlbum = (album: AlbumData, card: HTMLElement): void => {
    rememberGroup('album', album);
    void searchContext('open_detail', `album:${album.name}`, null);
    push({ type: 'album_detail', data: album, transitionSource: getCoverTransitionSource(card) });
  };

  const hasAnyResults =
    matchingArtists.length > 0 || matchingAlbums.length > 0 || matchingSongs.length > 0;

  const topResults = useMemo<TopSearchItem[]>(() => {
    const items: TopSearchItem[] = [];
    if (matchingArtists[0]) {
      items.push({ kind: 'artist', artist: matchingArtists[0] });
    }
    if (matchingAlbums[0]) {
      items.push({ kind: 'album', album: matchingAlbums[0] });
    }
    for (let i = 0; i < matchingSongs.length && items.length < 6; i += 1) {
      items.push({ kind: 'song', song: matchingSongs[i], index: i });
    }
    return items;
  }, [matchingArtists, matchingAlbums, matchingSongs]);

  return (
    <PageContainer
      compactHeader
      className="search-page"
      headerCenter={
        <div className="search-input flex h-8 w-[min(360px,50vw)] items-center gap-1.5 rounded-full bg-surface-container-lowest pr-1 pl-2.5 shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0_0_0.5px_rgba(0,0,0,0.06)] dark:bg-white/10 dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.1)] focus-within:outline-2 focus-within:outline-primary">
          <IoSearch aria-hidden="true" className="shrink-0 text-[15px] text-on-surface-variant" />
          <input
            ref={inputRef}
            type="search"
            aria-label={online ? t('search.online') : t('search.library')}
            placeholder={t('search.placeholder')}
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query && (
            <button
              type="button"
              aria-label={t('search.clear')}
              onClick={() => {
                updateQuery('');
                inputRef.current?.focus();
              }}
              className="flex size-6 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-on-surface/10 focus-visible:outline-2 focus-visible:outline-primary"
            >
              <IoClose aria-hidden="true" />
            </button>
          )}
        </div>
      }
      actions={onlineEnabled && <SearchSourceSwitch />}
    >
      {!query.trim() ? (
        <>
          <RecentSearches />
          <div className="flex flex-col items-center gap-5 pt-16 pb-6 text-center text-on-surface-variant">
            <IoSearch aria-hidden="true" className="size-12" />
            <p className="text-base leading-6 font-semibold">
              {online ? t('search.online') : t('search.inLibrary')}
            </p>
          </div>
        </>
      ) : online ? (
        onlineQuery && (
          <div className="pt-4">
            <OnlineSearchResults provider={provider} query={onlineQuery} />
          </div>
        )
      ) : loading ? (
        <div className="flex h-64 items-center justify-center text-on-surface-variant">
          <div className="animate-spin rounded-full size-7 border-2 border-on-surface/15 border-t-primary" />
        </div>
      ) : error ? (
        <div className="flex flex-col h-64 items-center justify-center text-primary">
          <p className="text-[15px] font-medium">{t('search.failed')}</p>
        </div>
      ) : hasAnyResults ? (
        <div className="search-results pt-4">
          <div className="search-sections">
            {topResults.length > 0 && (
              <section>
                <h2>{t('search.topResults')}</h2>
                <div className="search-top-grid">
                  {topResults.map((item) => {
                    const play = (): void => {
                      if (item.kind === 'song') {
                        void handlePlay(item.song, item.index, { restartIfCurrent: true }).catch(
                          console.error,
                        );
                        return;
                      }
                      void (
                        item.kind === 'artist'
                          ? playGroup('artist', item.artist.name, item.artist.songs)
                          : playGroup('album', item.album.name, item.album.songs)
                      ).catch(console.error);
                    };
                    const open = (card: HTMLElement): void => {
                      if (item.kind === 'artist') openArtist(item.artist);
                      else if (item.kind === 'album') openAlbum(item.album, card);
                      else play();
                    };
                    const title =
                      item.kind === 'artist'
                        ? item.artist.name
                        : item.kind === 'album'
                          ? item.album.name
                          : item.song.title;
                    const subtitle =
                      item.kind === 'artist'
                        ? t('search.artistSongs', { count: item.artist.count })
                        : item.kind === 'album'
                          ? t('search.album', { artist: item.album.artist })
                          : t('search.song', { artist: item.song.artist });
                    return (
                      <article
                        key={`top-${item.kind}-${title}-${item.kind === 'song' ? item.index : ''}`}
                        data-music-context-target
                        data-history-target={
                          item.kind === 'song' ? item.song.path : `${item.kind}:${title}`
                        }
                        className="search-top-card"
                      >
                        <div className="search-top-artwork">
                          {item.kind === 'song' ? (
                            <SongCoverOverlay
                              song={item.song}
                              className="size-full rounded-cover"
                              onPlay={play}
                            />
                          ) : (
                            <SharedCover
                              layoutId={`search-top-${item.kind}-${title}`}
                              className={`group/cover relative size-full overflow-hidden bg-surface-container-high ${item.kind === 'artist' ? 'search-portrait' : 'rounded-cover'}`}
                            >
                              {item.kind === 'artist' ? (
                                <ArtistPortrait
                                  artist={item.artist}
                                  className="size-full"
                                  iconClassName="text-3xl opacity-40"
                                />
                              ) : (
                                <CoverImage
                                  song={item.album.songs[0]}
                                  src={item.album.cover}
                                  className="absolute inset-0 size-full"
                                  iconClassName="text-3xl opacity-40"
                                />
                              )}
                              <button
                                type="button"
                                aria-label={
                                  item.kind === 'artist'
                                    ? t('library.goToArtist', { name: title })
                                    : t('library.goToAlbum', { name: title })
                                }
                                onClick={(event) => open(event.currentTarget)}
                                className="absolute inset-0 cursor-pointer rounded-[inherit]"
                              />
                              {item.kind === 'album' && (
                                <CardPlayButton variant="compact" onClick={play} />
                              )}
                            </SharedCover>
                          )}
                        </div>
                        <div className="min-w-0">
                          <button
                            type="button"
                            className={clsx(
                              'search-top-title',
                              item.kind !== 'song' && 'cursor-pointer',
                            )}
                            onClick={(event) => open(event.currentTarget.closest('article')!)}
                          >
                            {title}
                          </button>
                          <p className="search-top-subtitle">{subtitle}</p>
                        </div>
                        <SmartMusicContextMenu
                          className="search-top-menu"
                          items={
                            item.kind === 'song'
                              ? item.song
                              : item.kind === 'album'
                                ? item.album
                                : item.artist
                          }
                          context={item.kind === 'song' ? 'other' : 'library'}
                          onEdit={
                            item.kind === 'album' ? () => openEditAlbum(item.album) : undefined
                          }
                          hideSelect
                          variant="clean"
                          buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary! hover:opacity-100!"
                          onPlay={play}
                          tooltipText={t('common.more')}
                        />
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {matchingArtists.length > 0 && (
              <section>
                <h2>{t('common.artists')}</h2>
                <HorizontalShelf
                  label={t('common.artists')}
                  className="search-artist-shelf"
                  alignToCover
                >
                  {matchingArtists.map((artist) => {
                    const open = (): void => openArtist(artist);
                    return (
                      <article
                        data-history-target={`artist:${artist.name}`}
                        key={artist.name}
                        className="search-artist"
                      >
                        <SharedCover
                          data-shelf-cover
                          layoutId={`search-artist-${artist.name}`}
                          className="search-portrait"
                        >
                          <ArtistPortrait
                            artist={artist}
                            className="size-full"
                            iconClassName="text-3xl opacity-40"
                          />
                          <button
                            type="button"
                            aria-label={t('library.goToArtist', { name: artist.name })}
                            onClick={open}
                            className="absolute inset-0 cursor-pointer rounded-full"
                          />
                        </SharedCover>
                        <button
                          type="button"
                          className="search-artist-name cursor-pointer"
                          onClick={open}
                        >
                          {artist.name}
                        </button>
                      </article>
                    );
                  })}
                </HorizontalShelf>
              </section>
            )}

            {matchingAlbums.length > 0 && (
              <section>
                <h2>{t('common.albums')}</h2>
                <HorizontalShelf label={t('common.albums')} className="album-shelf" alignToCover>
                  {matchingAlbums.map((album) => {
                    const open = (card: HTMLElement): void => openAlbum(album, card);
                    const play = (): void => {
                      void playGroup('album', album.name, album.songs).catch(console.error);
                    };
                    return (
                      <article
                        key={`${album.name}-${album.artist}`}
                        data-music-context-target
                        data-history-target={`album:${album.artist}:${album.name}`}
                        className="album-card"
                      >
                        <SharedCover
                          data-shelf-cover
                          layoutId={`search-album-${album.artist}-${album.name}`}
                          className="group/cover relative aspect-square w-full overflow-hidden rounded-cover border border-black/5 bg-neutral-200 shadow-sm dark:border-white/5 dark:bg-neutral-800"
                        >
                          <CoverImage
                            song={album.songs[0]}
                            src={album.cover}
                            className="absolute inset-0 size-full"
                            iconClassName="text-6xl opacity-50"
                          />
                          <button
                            type="button"
                            aria-label={t('library.goToAlbum', { name: album.name })}
                            onClick={(event) => open(event.currentTarget)}
                            className="absolute inset-0 cursor-pointer focus-visible:outline-primary focus-visible:outline-offset-[-3px]"
                          />
                          <div className="cover-reveal pointer-events-none absolute inset-0 [--cover-reveal-dim:rgb(0_0_0/0.2)] group-hover/cover:reveal-cover-actions group-focus-within/cover:reveal-cover-actions">
                            <CardPlayButton
                              variant="cover"
                              className="pointer-events-auto"
                              onClick={play}
                            />
                            <SmartMusicContextMenu
                              className="pointer-events-auto absolute right-3 bottom-3"
                              variant="cover"
                              tooltipText={t('player.more')}
                              items={album}
                              context="library"
                              onPlay={play}
                              onEdit={() => openEditAlbum(album)}
                              hideSelect
                            />
                          </div>
                        </SharedCover>
                        <button
                          type="button"
                          onClick={(event) => open(event.currentTarget.closest('article')!)}
                          className="album-card-name cursor-pointer"
                        >
                          {album.name}
                        </button>
                        <span className="detail-secondary">{album.artist}</span>
                      </article>
                    );
                  })}
                </HorizontalShelf>
              </section>
            )}

            {matchingSongs.length > 0 && (
              <section>
                <h2>{t('common.songs')}</h2>
                <SongShelf
                  songs={matchingSongs}
                  subtitle="artist"
                  label={t('common.songs')}
                  onPlay={(index) => {
                    void handlePlay(matchingSongs[index], index, { restartIfCurrent: true }).catch(
                      console.error,
                    );
                  }}
                />
              </section>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col h-64 items-center justify-center text-on-surface-variant">
          <IoSearch aria-hidden="true" className="mb-3 text-[56px] text-on-surface-variant/45" />
          <p className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-on-surface">
            {t('search.noResults')}
          </p>
          <p className="mt-1.5 text-[15px] leading-5 text-on-surface-variant">
            {t('search.noResultsInfo')}
          </p>
        </div>
      )}
    </PageContainer>
  );
}
