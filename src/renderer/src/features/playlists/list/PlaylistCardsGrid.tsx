import { useTranslation } from 'react-i18next';
import SharedCover from '@/components/common/SharedCover';
import PlaylistCard from '@/features/playlists/list/PlaylistCard';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import favoritesCover from '@/assets/favorites-cover.svg';
import { useRef, useState } from 'react';
import clsx from 'clsx';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import { selectedCoverClassName, useItemSelection } from '@/hooks/useItemSelection';
import { useSelectionStore } from '@/store/useSelectionStore';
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
  onOpenPlaylist: (detail: PlaylistDetailState) => void;
  handlePlayFavorites: (shuffle?: boolean) => void;
  handleAddFavorites: (target: 'queue' | 'playlist') => Promise<void>;
  handlePlayPlaylist: (pl: Playlist, shuffle?: boolean) => Promise<void>;
  handleAddToQueue: (pl: Playlist) => Promise<void>;
  setEditPlaylist: (pl: Playlist) => void;
  playlistCoverPaths: Record<number, string[]>;
}

export default function PlaylistCardsGrid({
  filteredPlaylists,
  favoritesCount,
  onOpenPlaylist,
  handlePlayFavorites,
  handleAddFavorites,
  handlePlayPlaylist,
  handleAddToQueue,
  setEditPlaylist,
  playlistCoverPaths,
}: PlaylistCardsGridProps) {
  const { t } = useTranslation();
  const mainContentWidth = useMainContentWidth(
    getSparseGridBreakpoints(filteredPlaylists.length, 'cover'),
  );

  const gridRef = useRef<HTMLDivElement>(null);
  const selectedItems = useSelectionStore((state) => state.selectedItems);
  const { getCardHandlers } = useItemSelection(
    filteredPlaylists as Playlist[],
    getMusicItemId,
    gridRef,
  );
  /** The menu of several selected playlists. */
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: Playlist }>();

  return (
    <div ref={gridRef}>
      <VirtualizedGrid
        data={filteredPlaylists}
        itemKey={(_index, playlist) => getMusicItemId(playlist)}
        listClassName="grid content-grid-cover"
        listStyle={getSparseGridStyle(mainContentWidth, filteredPlaylists.length, 20, 'cover')}
        itemContent={(_index, pl) => {
          const id = getMusicItemId(pl);
          const isSelected = selectedItems.has(id);
          const selectionHandlers = getCardHandlers(id, (event) =>
            setContextMenu({ x: event.clientX, y: event.clientY, item: pl as Playlist }),
          );
          if (pl.id === 'favorites' || pl.id === 'playlist:favorites') {
            return (
              <div
                key="favorites"
                data-music-context-target
                role="presentation"
                {...selectionHandlers}
                onClick={(event) =>
                  onOpenPlaylist({
                    id: 'favorites',
                    name: t('common.favoriteSongs'),
                    transitionSource: getCoverTransitionSource(event.currentTarget),
                  })
                }
                className="group relative flex flex-col select-none min-w-0 cursor-pointer"
              >
                <SharedCover
                  data-transition-cover="playlist-cover-favorites"
                  layoutId="playlist-cover-favorites"
                  className={clsx(
                    'relative aspect-square rounded-cover overflow-hidden bg-surface-container apple-lockup-shadow',
                    isSelected && selectedCoverClassName,
                  )}
                >
                  <img
                    src={favoritesCover}
                    alt=""
                    loading="eager"
                    decoding="sync"
                    className="w-full h-full object-cover"
                  />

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
                    />
                  </div>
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
          return (
            <PlaylistCard
              key={playlist.id}
              historyTarget={`playlist:${playlist.id}`}
              name={playlist.name}
              provider={online && t(`providers.${online.provider}`)}
              count={playlist.song_count || 0}
              coverId={`playlist-cover-${playlist.id}`}
              selected={isSelected}
              selectionHandlers={selectionHandlers}
              onOpen={(element) =>
                onOpenPlaylist({
                  id: playlist.id,
                  name: playlist.name,
                  transitionSource: getCoverTransitionSource(element),
                })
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
                />
              </div>
            </PlaylistCard>
          );
        }}
      />
      {contextMenu && (
        <SmartCursorContextMenu
          {...contextMenu}
          context="playlist_list"
          onClose={() => setContextMenu(undefined)}
        />
      )}
    </div>
  );
}
