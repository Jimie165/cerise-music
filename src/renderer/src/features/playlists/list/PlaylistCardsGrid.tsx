import { useTranslation } from 'react-i18next';
import SharedCover from '@/components/common/SharedCover';
import PlaylistCard from '@/features/playlists/list/PlaylistCard';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import { IoCheckmark } from 'react-icons/io5';
import favoritesCover from '@/assets/favorites-cover.svg';
import clsx from 'clsx';
import { onlinePlaylistSource } from '@/features/playlists/playlistSorting';
import type { Playlist } from '@/types';
import type { PlaylistDetailState } from '@/store/useNavigationStore';
import { getMusicItemId } from '@/utils/musicItemUtils';
import CardPlayButton from '@/components/common/CardPlayButton';
import PlaylistCoverCollage from '@/components/common/PlaylistCoverCollage';
import CoverImage from '@/components/common/CoverImage';
import { FavoritesCardMenu, PlaylistCardMenu } from '@/features/playlists/list/PlaylistCardMenus';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';

type PlaylistGridItem =
  | Playlist
  | (Omit<Playlist, 'id'> & { id: 'favorites' | 'playlist:favorites' });

interface PlaylistCardsGridProps {
  filteredPlaylists: PlaylistGridItem[];
  favoritesCount: number;
  isSelectionMode: boolean;
  selectedIds: Set<string>;
  toggleSelection: (id: string, type: 'playlist', data: unknown) => void;
  toggleSelectionMode: (item: { id: string; type: 'playlist'; data: unknown }) => void;
  onOpenPlaylist: (detail: PlaylistDetailState) => void;
  handlePlayFavorites: (shuffle?: boolean) => void;
  handleAddFavorites: (target: 'queue' | 'playlist') => Promise<void>;
  handlePlayPlaylist: (pl: Playlist, shuffle?: boolean) => Promise<void>;
  handleAddToQueue: (pl: Playlist) => Promise<void>;
  setEditPlaylist: (pl: Playlist) => void;
  setContextMenu: (value: { x: number; y: number; playlist: Playlist } | null) => void;
  setFavoritesContextMenu: (value: { x: number; y: number } | null) => void;
  playlistCoverPaths: Record<number, string[]>;
}

export default function PlaylistCardsGrid({
  filteredPlaylists,
  favoritesCount,
  isSelectionMode,
  selectedIds,
  toggleSelection,
  toggleSelectionMode,
  onOpenPlaylist,
  handlePlayFavorites,
  handleAddFavorites,
  handlePlayPlaylist,
  handleAddToQueue,
  setEditPlaylist,
  setContextMenu,
  setFavoritesContextMenu,
  playlistCoverPaths,
}: PlaylistCardsGridProps) {
  const { t } = useTranslation();
  const mainContentWidth = useMainContentWidth(
    getSparseGridBreakpoints(filteredPlaylists.length, 'cover'),
  );

  return (
    <VirtualizedGrid
      data={filteredPlaylists}
      itemKey={(_index, playlist) => getMusicItemId(playlist)}
      listClassName="grid content-grid-cover"
      listStyle={getSparseGridStyle(mainContentWidth, filteredPlaylists.length, 20, 'cover')}
      itemContent={(_index, pl) => {
        if (pl.id === 'favorites' || pl.id === 'playlist:favorites') {
          const favoritesSelectionId = getMusicItemId(pl);
          const isSelected = selectedIds.has(favoritesSelectionId);
          return (
            <div
              key="favorites"
              data-music-context-target={!isSelectionMode || undefined}
              role="presentation"
              onClick={(event) => {
                if (isSelectionMode) {
                  toggleSelection(favoritesSelectionId, 'playlist', pl);
                } else {
                  onOpenPlaylist({
                    id: 'favorites',
                    name: t('common.favoriteSongs'),
                    transitionSource: getCoverTransitionSource(event.currentTarget),
                  });
                }
              }}
              onContextMenu={(e) => {
                if (!isSelectionMode) return;
                e.preventDefault();
                setContextMenu(null);
                setFavoritesContextMenu({ x: e.clientX, y: e.clientY });
              }}
              className={clsx(
                'group relative flex flex-col select-none min-w-0',
                !isSelectionMode && 'cursor-pointer',
              )}
            >
              <SharedCover
                data-transition-cover="playlist-cover-favorites"
                layoutId="playlist-cover-favorites"
                className="relative aspect-square rounded-cover overflow-hidden bg-surface-container apple-lockup-shadow"
              >
                <img
                  src={favoritesCover}
                  alt=""
                  loading="eager"
                  decoding="sync"
                  className="w-full h-full object-cover"
                />

                {isSelectionMode && (
                  <div
                    role="presentation"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelection(favoritesSelectionId, 'playlist', pl);
                    }}
                    className={clsx(
                      'absolute top-2.5 left-2.5 z-30 size-6 rounded-md flex items-center justify-center transition-all shadow-md',
                      isSelected
                        ? 'selection-accent bg-primary text-on-primary opacity-100'
                        : 'bg-black/25 backdrop-blur-md text-white border border-white/30 opacity-100',
                    )}
                  >
                    {isSelected ? <IoCheckmark className="text-lg" /> : null}
                  </div>
                )}

                {!isSelectionMode && (
                  <div className="cover-reveal absolute inset-0 rounded-cover group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions">
                    <CardPlayButton
                      variant="cover"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePlayFavorites();
                      }}
                    />
                    <FavoritesCardMenu
                      count={favoritesCount}
                      handlePlayFavorites={handlePlayFavorites}
                      handleAddFavorites={handleAddFavorites}
                      setFavoritesContextMenu={setFavoritesContextMenu}
                      setContextMenu={setContextMenu}
                      onSelect={() =>
                        toggleSelectionMode({
                          id: favoritesSelectionId,
                          type: 'playlist',
                          data: pl,
                        })
                      }
                    />
                  </div>
                )}
                {isSelectionMode && (
                  <div className="absolute inset-0 bg-black/15 transition-opacity pointer-events-none" />
                )}
              </SharedCover>
              <div className="mt-1.5 flex flex-col min-w-0">
                <h3
                  className={clsx(
                    'truncate text-[13px] leading-[1.35]',
                    isSelected ? 'text-primary font-medium' : 'text-on-surface font-normal',
                  )}
                >
                  {t('common.favoriteSongs')}
                </h3>
                <div className="mt-px flex items-center gap-2 text-[13px] leading-[1.35] text-on-surface-variant">
                  <span>{t('common.songCount', { count: favoritesCount })}</span>
                </div>
              </div>
            </div>
          );
        }

        const playlist = pl as Playlist;
        const online = onlinePlaylistSource(playlist.source);
        const id = getMusicItemId(playlist);
        const isSelected = selectedIds.has(id);
        return (
          <PlaylistCard
            key={playlist.id}
            historyTarget={`playlist:${playlist.id}`}
            name={playlist.name}
            provider={online && t(`providers.${online.provider}`)}
            count={playlist.song_count || 0}
            coverId={`playlist-cover-${playlist.id}`}
            selecting={isSelectionMode}
            selected={isSelected}
            onOpen={(element) => {
              if (isSelectionMode) toggleSelection(id, 'playlist', playlist);
              else
                onOpenPlaylist({
                  id: playlist.id,
                  name: playlist.name,
                  transitionSource: getCoverTransitionSource(element),
                });
            }}
            onContextMenu={
              !isSelectionMode
                ? undefined
                : (event) => {
                    event.preventDefault();
                    setFavoritesContextMenu(null);
                    setContextMenu({ x: event.clientX, y: event.clientY, playlist });
                  }
            }
            cover={
              playlist.cover_path ? (
                <CoverImage src={playlist.cover_path} className="w-full h-full object-cover" />
              ) : (
                <PlaylistCoverCollage
                  songs={[]}
                  coverPaths={playlistCoverPaths[playlist.id] || []}
                />
              )
            }
          >
            {isSelectionMode && (
              <div
                role="presentation"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSelection(id, 'playlist', playlist);
                }}
                className={clsx(
                  'absolute top-2.5 left-2.5 z-30 size-6 rounded-md flex items-center justify-center transition-all shadow-md',
                  isSelected
                    ? 'selection-accent bg-primary text-on-primary opacity-100'
                    : 'bg-black/25 backdrop-blur-md text-white border border-white/30 opacity-100',
                )}
              >
                {isSelected ? <IoCheckmark className="text-lg" /> : null}
              </div>
            )}

            {!isSelectionMode && (
              <div className="cover-reveal absolute inset-0 group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions">
                <CardPlayButton
                  variant="cover"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handlePlayPlaylist(playlist).catch(console.error);
                  }}
                />
                <PlaylistCardMenu
                  pl={playlist}
                  handlePlayPlaylist={handlePlayPlaylist}
                  handleAddToQueue={handleAddToQueue}
                  setEditPlaylist={setEditPlaylist}
                  setContextMenu={setContextMenu}
                  setFavoritesContextMenu={setFavoritesContextMenu}
                  onSelect={() => toggleSelectionMode({ id, type: 'playlist', data: playlist })}
                />
              </div>
            )}

            {isSelectionMode && (
              <div className="absolute inset-0 bg-primary/10 transition-opacity" />
            )}
          </PlaylistCard>
        );
      }}
    />
  );
}
