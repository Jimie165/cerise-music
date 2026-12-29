import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { IoCheckmarkCircle, IoEllipseOutline } from 'react-icons/io5';
import clsx from 'clsx';
import CardPlayButton from '@/components/common/CardPlayButton';
import OnlineCardMenu from '@/features/online-music/OnlineCardMenu';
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
  const { t } = useTranslation();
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
  const { handleAddToPlaylist } = useSongOperations({
    items: [item],
    context: 'playlist_list',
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
      className={clsx(
        'group flex flex-col rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary',
        !isSelectionMode && 'cursor-pointer',
      )}
    >
      <SharedCover
        data-transition-cover={coverId}
        layoutId={coverId}
        className="relative aspect-square overflow-hidden rounded-cover bg-surface-container apple-lockup-shadow"
      >
        <OnlineMusicCover
          path={playlist.cover}
          provider={provider}
          playlistId={playlist.id}
          className="h-full w-full"
        />
        {selected && (
          <div className="pointer-events-none absolute inset-0 z-10 bg-black/30 transition-opacity duration-150" />
        )}
        {isSelectionMode ? (
          <div className="absolute top-2.5 left-2.5 z-20">
            <div className="size-6 rounded-md bg-white/80 dark:bg-black/65 backdrop-blur-md flex items-center justify-center transition-colors">
              {selected ? (
                <IoCheckmarkCircle className="selection-accent text-primary text-xl" />
              ) : (
                <IoEllipseOutline className="text-on-surface/75 text-xl" />
              )}
            </div>
          </div>
        ) : (
          <div className="cover-reveal absolute inset-0 [--cover-reveal-dim:linear-gradient(to_top,rgb(0_0_0/0.4),transparent)] group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions">
            {!busy && <CardPlayButton variant="cover" onClick={() => onPlay(playlist)} />}
            {!busy && (
              <OnlineCardMenu
                className="absolute bottom-3 right-3"
                onSelect={select}
                target={{
                  provider,
                  playlist,
                  play: (mode) => {
                    if (mode === 'add') void handleAddToPlaylist();
                    else if (mode === 'queue') onAddToQueue(playlist);
                    else onPlay(playlist, mode === 'shuffle');
                  },
                }}
              />
            )}
          </div>
        )}
      </SharedCover>
      <h3
        className={clsx(
          'mt-2 truncate text-[13px] leading-snug',
          selected ? 'text-primary font-medium' : 'text-on-surface',
        )}
      >
        {playlist.name}
      </h3>
      <p className="truncate text-xs leading-snug text-on-surface-variant">
        {playlist.owned ? t('online.myPlaylist') : t('online.subscribedPlaylist')} ·{' '}
        {t('online.trackCount', { count })}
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
