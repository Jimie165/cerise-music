import { useState, useEffect, useMemo, useRef } from 'react';
import clsx from 'clsx';
import { IoFolder, IoCheckmarkCircle, IoEllipseOutline } from 'react-icons/io5';
import favoritesCover from '@/assets/favorites-cover.svg';
import PageContainer from '@/components/layout/PageContainer';
import OpenFileMenu from '@/features/home/components/OpenFileMenu';
import EmptyState from '@/features/home/components/EmptyState';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { libraryService } from '@/services/libraryService';

import type { RecentItem, SongMetadata } from '@/types';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import CoverImage from '@/components/common/CoverImage';
import PlaylistCoverCollage from '@/components/common/PlaylistCoverCollage';

import CardPlayButton from '@/components/common/CardPlayButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import { useRecentPlayback } from '@/features/home/hooks/useRecentPlayback';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';

function PlaylistGridCover({ item }: { item: RecentItem }) {
  const [coverPaths, setCoverPaths] = useState<string[]>([]);
  const { libraryVersion, playlistVersion } = useLibraryStore();

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const playlistId = Number.parseInt(item.id.replace('playlist:', ''), 10);
      if (!Number.isInteger(playlistId)) return;
      const paths = await libraryService.getPlaylistCoverPaths(
        playlistId,
        useLibraryStore.getState().getPlaylistSettings(playlistId.toString()),
      );
      if (!cancelled) setCoverPaths(paths);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [item.id, libraryVersion, playlistVersion]);

  return <PlaylistCoverCollage songs={[]} coverPaths={coverPaths} className="w-full h-full" />;
}

export default function MusicGrid() {
  const { recentHistory } = useLibraryStore();
  const sectionRef = useRef<HTMLElement>(null);
  const contentWidth = useMainContentWidth(
    getSparseGridBreakpoints(recentHistory.length, 'large'),
    sectionRef,
  );
  const recentCoverSongs = useMemo(
    () =>
      new Map<string, SongMetadata>(
        recentHistory.map((item) => [
          item.id,
          {
            title: item.title,
            artist: item.artist || '',
            album: '',
            duration: 0,
            path: item.path,
            cover: null,
            cover_path: item.cover_path,
          },
        ]),
      ),
    [recentHistory],
  );
  const {
    isSelectionMode,
    selectedIds,
    toggleSelection,
    toggleSelectionMode,
    selectAllRequested,
    setSelectAllRequested,
    selectAll,
    setSelectableIds,
  } = useSelectionStore();
  const {
    contextMenu,
    setContextMenu,
    handleContextMenu,
    handleItemClick,
    handleOpenFolder,
    handleOpenFile,
  } = useRecentPlayback();

  useEffect(() => {
    if (selectAllRequested && isSelectionMode) {
      const items = recentHistory.map((item) => ({ id: item.id, data: item }));
      selectAll(items, 'recent');
      setSelectAllRequested(false);
    }
  }, [selectAllRequested, isSelectionMode, recentHistory, selectAll, setSelectAllRequested]);

  useEffect(() => {
    if (!isSelectionMode) return;
    setSelectableIds(recentHistory.map((item) => item.id));
  }, [isSelectionMode, recentHistory, setSelectableIds]);

  return (
    <PageContainer
      title="主页"
      headerDivider={false}
      actions={
        <OpenFileMenu
          onOpenFile={() => {
            void handleOpenFile().catch(console.error);
          }}
          onOpenFolder={() => {
            void handleOpenFolder().catch(console.error);
          }}
        />
      }
    >
      <section ref={sectionRef} className="content-grid-large-host">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-[17px] font-bold leading-[22px] tracking-[-0.015em] text-on-surface">
            最近播放
          </h2>
        </div>

        {recentHistory.length === 0 ? (
          <EmptyState
            onOpenFile={() => {
              void handleOpenFile().catch(console.error);
            }}
          />
        ) : (
          <VirtualizedGrid
            data={recentHistory}
            itemKey={(_index, item) => item.id}
            listClassName="grid content-grid-large pt-3"
            listStyle={getSparseGridStyle(contentWidth, recentHistory.length, 24, 'large')}
            itemContent={(_index, item) => {
              const isSelected = selectedIds.has(item.id);
              const description = `${item.description}${item.album ? ` · ${item.album}` : ''}`;

              return (
                <div
                  data-history-target={item.id}
                  data-history-position={_index}
                  key={item.id}
                  role="presentation"
                  className="group flex flex-col cursor-pointer relative select-none min-w-0"
                  onClick={(e) => {
                    void handleItemClick(item, e).catch(console.error);
                  }}
                  onContextMenu={(e) => handleContextMenu(e, item)}
                >
                  <div
                    data-shelf-cover
                    className={clsx(
                      'aspect-square w-full rounded-[8px] apple-lockup-shadow bg-surface-container overflow-hidden relative flex items-center justify-center',
                      isSelected && 'ring-2 ring-primary',
                    )}
                  >
                    {item.type === 'folder' ? (
                      <IoFolder className="text-5xl text-primary/75" />
                    ) : item.type === 'playlist' ? (
                      item.id === 'playlist:favorites' ? (
                        <img
                          src={favoritesCover}
                          alt=""
                          loading="eager"
                          decoding="sync"
                          className="w-full h-full object-cover"
                        />
                      ) : item.cover_path ? (
                        <CoverImage src={item.cover_path} className="w-full h-full" />
                      ) : (
                        <PlaylistGridCover item={item} />
                      )
                    ) : (
                      <CoverImage
                        song={recentCoverSongs.get(item.id)}
                        className="w-full h-full"
                        iconClassName="text-5xl opacity-40"
                      />
                    )}

                    {isSelected && (
                      <div className="absolute inset-0 bg-black/30 z-10 transition-opacity duration-150" />
                    )}

                    {isSelectionMode && (
                      <div className="absolute top-2.5 left-2.5 z-20">
                        <div
                          role="presentation"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelection(item.id, item.type, item);
                          }}
                          className="size-6 rounded-md bg-white/80 dark:bg-black/65 backdrop-blur-md flex items-center justify-center transition-colors"
                        >
                          {isSelected ? (
                            <IoCheckmarkCircle className="selection-accent text-primary text-xl" />
                          ) : (
                            <IoEllipseOutline className="text-on-surface/75 text-xl" />
                          )}
                        </div>
                      </div>
                    )}

                    {!isSelectionMode && (
                      <div className="cover-reveal absolute inset-0 group-hover:[--cover-reveal:1]">
                        <CardPlayButton
                          variant="cover"
                          onClick={() => {
                            void handleItemClick(item).catch(console.error);
                          }}
                          className="bottom-2.5 left-2.5"
                        />
                        <SmartMusicContextMenu
                          className="absolute bottom-2.5 right-2.5"
                          variant="cover"
                          tooltipText="更多"
                          items={item}
                          context="recent"
                          onPlay={() => {
                            void handleItemClick(item).catch(console.error);
                          }}
                          isSelected={isSelected}
                          onSelect={() =>
                            isSelectionMode
                              ? toggleSelection(item.id, item.type, item)
                              : toggleSelectionMode({ id: item.id, type: item.type, data: item })
                          }
                        />
                      </div>
                    )}
                  </div>

                  <div className="mt-1.5 flex flex-col min-w-0">
                    <CustomTooltip
                      text={item.title}
                      onlyWhenOverflow
                      className="inline-block w-fit max-w-full min-w-0 align-top"
                    >
                      <span
                        className={clsx(
                          'block truncate text-[13px] leading-[1.35]',
                          isSelected ? 'text-primary font-medium' : 'text-on-surface font-normal',
                        )}
                      >
                        {item.title}
                      </span>
                    </CustomTooltip>
                    <CustomTooltip
                      text={description}
                      onlyWhenOverflow
                      className="inline-block w-fit max-w-full min-w-0 align-top"
                    >
                      <span className="mt-[1px] block truncate text-[13px] leading-[1.35] text-on-surface-variant">
                        {description}
                      </span>
                    </CustomTooltip>
                  </div>
                </div>
              );
            }}
          />
        )}

        {contextMenu && (
          <SmartCursorContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            item={contextMenu.item}
            context="recent"
            onClose={() => setContextMenu(null)}
            isSelected={selectedIds.has(contextMenu.item.id)}
            onSelect={() => {
              const { id, type } = contextMenu.item;
              if (isSelectionMode) {
                toggleSelection(id, type, contextMenu.item);
              } else {
                toggleSelectionMode({ id, type, data: contextMenu.item });
              }
              setContextMenu(null);
            }}
          />
        )}
      </section>
    </PageContainer>
  );
}
