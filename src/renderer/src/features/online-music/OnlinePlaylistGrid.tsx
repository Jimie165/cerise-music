import { useShallow } from 'zustand/react/shallow';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { IoCheckmark } from 'react-icons/io5';
import clsx from 'clsx';
import CardPlayButton from '@/components/common/CardPlayButton';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';
import SharedCover from '@/components/common/SharedCover';
import OnlineMusicCover from '@/features/online-music/OnlineMusicCover';
import type { MusicProvider, OnlinePlaylist } from '@/features/online-music/types';
import { useSongOperations } from '@/hooks/menu/useSongOperations';
import { useSelectionStore } from '@/store/useSelectionStore';
import { onlinePlaylistItem } from '@/features/online-music/onlineMusicService';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';
import {
  onlinePlaylistTrackCount,
  subscribeOnlinePlaylistTracks,
} from '@/features/online-music/onlinePlaylistCache';

interface OnlinePlaylistGridProps {
  playlists: OnlinePlaylist[];
  provider: MusicProvider;
  busy: boolean;
  onOpen: (playlist: OnlinePlaylist, card: HTMLElement) => void;
  onPlay: (playlist: OnlinePlaylist, shuffle?: boolean) => void;
  onAddToQueue: (playlist: OnlinePlaylist) => void;
}

function OnlinePlaylistCard({
  playlist,
  provider,
  busy,
  onOpen,
  onPlay,
  onAddToQueue,
}: Omit<OnlinePlaylistGridProps, 'playlists'> & { playlist: OnlinePlaylist }) {
  const loadedCount = useSyncExternalStore(subscribeOnlinePlaylistTracks, () =>
    onlinePlaylistTrackCount(provider, playlist.id),
  );
  const count = loadedCount ?? playlist.count;
  const isSelectionMode = useSelectionStore((state) => state.isSelectionMode);
  const toggleSelection = useSelectionStore((state) => state.toggleSelection);
  const toggleSelectionMode = useSelectionStore((state) => state.toggleSelectionMode);
  const item = useMemo(
    () => onlinePlaylistItem(provider, { ...playlist, count }),
    [provider, playlist, count],
  );
  const selected = useSelectionStore((state) => state.selectedIds.has(item.id));
  const select = () => {
    if (isSelectionMode) toggleSelection(item.id, 'playlist', item);
    else toggleSelectionMode({ id: item.id, type: 'playlist', data: item });
  };
  const { menuItems } = useSongOperations({
    items: [item],
    context: 'playlist_list',
    isSelected: selected,
    onSelect: select,
    onPlay: () => {
      if (!busy) onPlay(playlist);
    },
    onShuffle: () => {
      if (!busy) onPlay(playlist, true);
    },
    onAddToQueue: () => {
      if (!busy) onAddToQueue(playlist);
    },
  });
  const coverId = `online-playlist-cover-${provider}-${playlist.id}`;
  const open = (card: HTMLElement) => {
    if (isSelectionMode) select();
    else onOpen(playlist, card);
  };
  return (
    <div
      data-history-target={`${provider}:playlist:${playlist.id}`}
      data-music-context-target
      role="presentation"
      onClick={(event) => open(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' '))
          return;
        event.preventDefault();
        open(event.currentTarget);
      }}
      className="group flex cursor-pointer flex-col rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
    >
      <SharedCover
        data-transition-cover={coverId}
        layoutId={coverId}
        className={clsx(
          'relative aspect-square overflow-hidden rounded-cover bg-neutral-100 shadow-[0_2px_10px_rgba(0,0,0,0.08)] ring-1 ring-black/5 dark:bg-neutral-800 dark:ring-white/10',
          selected && 'ring-2 ring-primary',
        )}
      >
        <OnlineMusicCover
          path={playlist.cover}
          provider={provider}
          playlistId={playlist.id}
          className="h-full w-full"
        />
        {isSelectionMode ? (
          <>
            <div className="pointer-events-none absolute inset-0 bg-primary/10" />
            <span
              className={`absolute left-2 top-2 grid size-6 place-items-center rounded-md ${selected ? 'selection-accent bg-primary text-on-primary' : 'border border-white/30 bg-black/20 text-white backdrop-blur-md'}`}
            >
              {selected && <IoCheckmark className="text-lg" />}
            </span>
          </>
        ) : (
          <div className="cover-reveal absolute inset-0 [--cover-reveal-dim:linear-gradient(to_top,rgb(0_0_0/0.4),transparent)] group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions">
            {!busy && <CardPlayButton variant="cover" onClick={() => onPlay(playlist)} />}
            {!busy && (
              <MusicContextMenu
                className="absolute bottom-3 right-3"
                variant="cover"
                tooltipText="更多"
                groups={menuItems}
              />
            )}
          </div>
        )}
      </SharedCover>
      <h3 className="mt-2 truncate text-[13px] leading-snug text-on-surface">{playlist.name}</h3>
      <p className="truncate text-xs leading-snug text-on-surface-variant">
        {playlist.owned ? '自建歌单' : '收藏歌单'} · {count} 首
      </p>
    </div>
  );
}

export default function OnlinePlaylistGrid({
  playlists,
  provider,
  busy,
  onOpen,
  onPlay,
  onAddToQueue,
}: OnlinePlaylistGridProps) {
  const width = useMainContentWidth(getSparseGridBreakpoints(playlists.length, 'cover'));
  const items = useMemo(
    () => playlists.map((playlist) => onlinePlaylistItem(provider, playlist)),
    [playlists, provider],
  );
  const {
    isSelectionMode,
    selectAllRequested,
    setSelectAllRequested,
    selectAll,
    setSelectableIds,
  } = useSelectionStore(
    useShallow((state) => ({
      isSelectionMode: state.isSelectionMode,
      selectAllRequested: state.selectAllRequested,
      setSelectAllRequested: state.setSelectAllRequested,
      selectAll: state.selectAll,
      setSelectableIds: state.setSelectableIds,
    })),
  );
  useEffect(() => {
    if (isSelectionMode) setSelectableIds(items.map((item) => item.id));
  }, [isSelectionMode, items, setSelectableIds]);
  useEffect(() => {
    if (!isSelectionMode || !selectAllRequested) return;
    selectAll(
      items.map((item) => ({ id: item.id, data: item })),
      'playlist',
    );
    setSelectAllRequested(false);
  }, [isSelectionMode, selectAllRequested, items, selectAll, setSelectAllRequested]);
  return (
    <VirtualizedGrid
      data={playlists}
      itemKey={(_index, playlist) => `${provider}/${playlist.id}`}
      listClassName="grid content-grid-cover"
      listStyle={getSparseGridStyle(width, playlists.length, 20, 'cover')}
      itemContent={(_index, playlist) => (
        <OnlinePlaylistCard
          playlist={playlist}
          provider={provider}
          busy={busy}
          onOpen={onOpen}
          onPlay={onPlay}
          onAddToQueue={onAddToQueue}
        />
      )}
    />
  );
}
