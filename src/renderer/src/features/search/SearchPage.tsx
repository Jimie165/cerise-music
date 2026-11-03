import { useState, useEffect, useMemo, useRef } from 'react';
import type { SongMetadata } from '@/types';
import { libraryService } from '@/services/libraryService';
import PageContainer from '@/components/layout/PageContainer';
import SongListView from '@/features/library/components/SongListView';
import ArtistGridView, { type ArtistData } from '@/features/library/components/ArtistGridView';
import AlbumGridView, { type AlbumData } from '@/features/library/components/AlbumGridView';
import CoverImage from '@/components/common/CoverImage';
import CardPlayButton from '@/components/common/CardPlayButton';
import { IoSearch, IoClose } from 'react-icons/io5';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { buildAlbums } from '@/features/library/utils/grouping';

type TopSearchItem =
  | { kind: 'artist'; artist: ArtistData }
  | { kind: 'album'; album: AlbumData }
  | { kind: 'song'; song: SongMetadata; index: number };

const buildRecentForSong = (s: SongMetadata) => ({
  id: s.path || '',
  type: 'file' as const,
  title: s.title,
  description: s.artist,
  cover: null,
  cover_path: s.cover_path || null,
  path: s.path || '',
  lastPlayed: Date.now(),
  artist: s.artist,
});

export default function SearchPage() {
  const query = useNavigationStore((state) => state.searchQuery);
  const setSearchQuery = useNavigationStore((state) => state.setSearchQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  const updateQuery = (value: string): void => {
    setSearchQuery(value);
    useSelectionStore.getState().clearSelection();
  };
  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);
  const [results, setResults] = useState<SongMetadata[]>([]);
  const [completedQuery, setCompletedQuery] = useState<string | null>(null);
  const loading = Boolean(query.trim()) && completedQuery !== query;
  const [error, setError] = useState<string | null>(null);

  const { playSong } = usePlaybackActions();
  const { push } = useNavigationStore();

  useEffect(() => {
    let isCancelled = false;

    const performSearch = async (): Promise<void> => {
      if (!query.trim()) {
        setResults([]);
        setError(null);
        setCompletedQuery(query);
        return;
      }

      setError(null);

      try {
        const songs = await libraryService.search(query);
        if (!isCancelled) {
          setResults(songs);
        }
      } catch (err) {
        if (!isCancelled) {
          console.error('Search failed:', err);
          setError('搜索失败，请稍后重试');
        }
      } finally {
        if (!isCancelled) {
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
  }, [query]);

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

  const handlePlay = async (
    song: SongMetadata,
    index: number,
    options?: { restartIfCurrent?: boolean },
  ): Promise<void> => {
    await playSong({
      song,
      index,
      playlist: matchingSongs,
      options: {
        ...options,
        buildRecentItem: buildRecentForSong,
      },
    });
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
    for (let i = 0; i < matchingSongs.length && items.length < 3; i += 1) {
      items.push({ kind: 'song', song: matchingSongs[i], index: i });
    }
    return items.slice(0, 3);
  }, [matchingArtists, matchingAlbums, matchingSongs]);

  return (
    <PageContainer
      compactHeader
      headerCenter={
        <div className="flex h-8 w-[min(360px,50vw)] items-center gap-1.5 rounded-full bg-surface-container-lowest pr-1 pl-2.5 shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0_0_0.5px_rgba(0,0,0,0.06)] dark:bg-white/[0.1] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.1)] focus-within:outline-2 focus-within:outline-primary">
          <IoSearch aria-hidden="true" className="shrink-0 text-[15px] text-on-surface-variant" />
          <input
            ref={inputRef}
            type="search"
            aria-label="搜索资料库"
            placeholder="搜索歌曲、艺人或专辑"
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query && (
            <button
              type="button"
              aria-label="清除搜索"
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
    >
      {!query.trim() ? (
        <div className="flex h-72 flex-col items-center justify-center text-center">
          <IoSearch aria-hidden="true" className="mb-3 text-[56px] text-on-surface-variant/45" />
          <p className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-on-surface">
            搜索你的资料库
          </p>
        </div>
      ) : loading ? (
        <div className="flex h-64 items-center justify-center text-on-surface-variant">
          <div className="animate-spin rounded-full size-7 border-2 border-on-surface/15 border-t-primary" />
        </div>
      ) : error ? (
        <div className="flex flex-col h-64 items-center justify-center text-primary">
          <p className="text-[15px] font-medium">{error}</p>
        </div>
      ) : hasAnyResults ? (
        <div className="pt-4 pb-12 flex flex-col gap-9">
          {topResults.length > 0 && (
            <section>
              <h2 className="text-[17px] font-bold leading-[22px] tracking-[-0.015em] mb-3.5 text-on-surface">
                最佳结果
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {topResults.map((item) => {
                  if (item.kind === 'artist') {
                    const { artist } = item;
                    return (
                      <div
                        key={`top-artist-${artist.name}`}
                        role="presentation"
                        onClick={() => push({ type: 'artist_detail', data: artist })}
                        className="group relative grid grid-cols-[80px_minmax(0,1fr)] items-center gap-3.5 p-3 rounded-[10px] bg-black/[0.035] dark:bg-white/[0.06] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] cursor-pointer transition-colors select-none"
                      >
                        <div className="relative size-20 rounded-full overflow-hidden bg-surface-container apple-lockup-shadow">
                          <CoverImage
                            song={artist.songs[0]}
                            src={artist.cover}
                            className="w-full h-full object-cover"
                            iconClassName="text-3xl opacity-40"
                          />
                          <div className="absolute inset-0 bg-[#333333]/30 opacity-0 group-hover:opacity-100 transition-opacity duration-100 ease-in">
                            <CardPlayButton
                              variant="cover"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (artist.songs.length > 0) {
                                  void playSong({
                                    song: artist.songs[0],
                                    index: 0,
                                    playlist: artist.songs,
                                  }).catch(console.error);
                                }
                              }}
                              className="bottom-1.5 left-1.5"
                            />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[15px] font-semibold text-on-surface">
                            {artist.name}
                          </div>
                          <div className="mt-0.5 truncate text-[13px] text-on-surface-variant">
                            艺人 · {artist.count} 首歌曲
                          </div>
                        </div>
                      </div>
                    );
                  }
                  if (item.kind === 'album') {
                    const { album } = item;
                    return (
                      <div
                        key={`top-album-${album.name}-${album.artist}`}
                        role="presentation"
                        onClick={() => push({ type: 'album_detail', data: album })}
                        className="group relative grid grid-cols-[80px_minmax(0,1fr)] items-center gap-3.5 p-3 rounded-[10px] bg-black/[0.035] dark:bg-white/[0.06] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] cursor-pointer transition-colors select-none"
                      >
                        <div className="relative size-20 rounded-[6px] overflow-hidden bg-surface-container apple-lockup-shadow">
                          <CoverImage
                            song={album.songs[0]}
                            src={album.cover}
                            className="w-full h-full object-cover"
                            iconClassName="text-3xl opacity-40"
                          />
                          <div className="absolute inset-0 bg-[#333333]/30 opacity-0 group-hover:opacity-100 transition-opacity duration-100 ease-in">
                            <CardPlayButton
                              variant="cover"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (album.songs.length > 0) {
                                  void playSong({
                                    song: album.songs[0],
                                    index: 0,
                                    playlist: album.songs,
                                  }).catch(console.error);
                                }
                              }}
                              className="bottom-1.5 left-1.5"
                            />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[15px] font-semibold text-on-surface">
                            {album.name}
                          </div>
                          <div className="mt-0.5 truncate text-[13px] text-on-surface-variant">
                            专辑 · {album.artist}
                          </div>
                        </div>
                      </div>
                    );
                  }
                  const { song, index } = item;
                  return (
                    <div
                      key={`top-song-${song.path || song.id || index}`}
                      role="presentation"
                      onClick={() => {
                        void handlePlay(song, index, { restartIfCurrent: true }).catch(
                          console.error,
                        );
                      }}
                      className="group relative grid grid-cols-[80px_minmax(0,1fr)] items-center gap-3.5 p-3 rounded-[10px] bg-black/[0.035] dark:bg-white/[0.06] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] cursor-pointer transition-colors select-none"
                    >
                      <div className="relative size-20 rounded-[6px] overflow-hidden bg-surface-container apple-lockup-shadow">
                        <CoverImage
                          song={song}
                          className="w-full h-full object-cover"
                          iconClassName="text-3xl opacity-40"
                        />
                        <div className="absolute inset-0 bg-[#333333]/30 opacity-0 group-hover:opacity-100 transition-opacity duration-100 ease-in">
                          <CardPlayButton
                            variant="cover"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handlePlay(song, index, { restartIfCurrent: true }).catch(
                                console.error,
                              );
                            }}
                            className="bottom-1.5 left-1.5"
                          />
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[15px] font-semibold text-on-surface">
                          {song.title}
                        </div>
                        <div className="mt-0.5 truncate text-[13px] text-on-surface-variant">
                          歌曲 · {song.artist}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {matchingArtists.length > 0 && (
            <section>
              <h2 className="text-[17px] font-bold leading-[22px] tracking-[-0.015em] mb-3.5 text-on-surface">
                艺人
              </h2>
              <ArtistGridView
                coverScope="search-artists"
                artists={matchingArtists}
                onPlayArtist={(artist) => {
                  if (artist.songs.length > 0) {
                    void playSong({
                      song: artist.songs[0],
                      index: 0,
                      playlist: artist.songs,
                    }).catch(console.error);
                  }
                }}
                onOpenArtist={(artist) => push({ type: 'artist_detail', data: artist })}
              />
            </section>
          )}

          {matchingAlbums.length > 0 && (
            <section>
              <h2 className="text-[17px] font-bold leading-[22px] tracking-[-0.015em] mb-3.5 text-on-surface">
                专辑
              </h2>
              <AlbumGridView
                coverScope="search-albums"
                albums={matchingAlbums}
                hideYear={true}
                onPlayAlbum={(album) => {
                  if (album.songs.length > 0) {
                    void playSong({ song: album.songs[0], index: 0, playlist: album.songs }).catch(
                      console.error,
                    );
                  }
                }}
                onOpenAlbum={(album) => push({ type: 'album_detail', data: album })}
                onOpenArtist={(artistName) =>
                  push({
                    type: 'artist_detail',
                    data: { name: artistName, songs: [], count: 0, albumCount: 0, cover: null },
                  })
                }
              />
            </section>
          )}

          {matchingSongs.length > 0 && (
            <section>
              <h2 className="text-[17px] font-bold leading-[22px] tracking-[-0.015em] mb-2 text-on-surface">
                歌曲
              </h2>
              <SongListView
                songs={matchingSongs}
                onPlay={(song, index, options) => {
                  void handlePlay(song, index, options).catch(console.error);
                }}
              />
            </section>
          )}
        </div>
      ) : (
        <div className="flex flex-col h-64 items-center justify-center text-on-surface-variant">
          <IoSearch aria-hidden="true" className="mb-3 text-[56px] text-on-surface-variant/45" />
          <p className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-on-surface">
            没有找到相关结果
          </p>
          <p className="mt-1.5 text-[15px] leading-5 text-on-surface-variant">
            尝试搜索其他歌曲、艺人或专辑名称
          </p>
        </div>
      )}
    </PageContainer>
  );
}
