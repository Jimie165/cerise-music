import { useTranslation } from 'react-i18next';
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import clsx from 'clsx';
import CardPlayButton from '@/components/common/CardPlayButton';
import OnlineCardMenu from '@/features/online-music/OnlineCardMenu';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';
import SharedCover from '@/components/common/SharedCover';
import OnlineMusicCover from '@/features/online-music/OnlineMusicCover';
import type { MusicProvider, OnlinePlaylist } from '@/features/online-music/types';
import { useSongOperations } from '@/hooks/menu/useSongOperations';
import { useSelectionStore } from '@/store/useSelectionStore';
import { selectedCoverClassName, useItemSelection } from '@/hooks/useItemSelection';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import { getMusicItemId } from '@/utils/musicItemUtils';
import type { RecentItem } from '@/types';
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
  selectionHandlers,
}: Omit<OnlinePlaylistGridProps, 'playlists'> & {
  playlist: OnlinePlaylist;
  selectionHandlers: ReturnType<ReturnType<typeof useItemSelection>['getCardHandlers']>;
}) {
  const { t } = useTranslation();
  const loadedCount = useSyncExternalStore(subscribeOnlinePlaylistTracks, () =>
    onlinePlaylistTrackCount(provider, playlist.id),
  );
  const count = loadedCount ?? playlist.count;
  const item = useMemo(
    () => onlinePlaylistItem(provider, { ...playlist, count }),
    [provider, playlist, count],
  );
  const selected = useSelectionStore((state) => state.selectedItems.has(item.id));
  const { handleAddToPlaylist } = useSongOperations({
    items: [item],
    context: 'playlist_list',
  });
  const coverId = `online-playlist-cover-${provider}-${playlist.id}`;
  return (
    <div
      data-history-target={`${provider}:playlist:${playlist.id}`}
      data-music-context-target
      role="presentation"
      {...selectionHandlers}
      onClick={(event) => onOpen(playlist, event.currentTarget)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' '))
          return;
        event.preventDefault();
        onOpen(playlist, event.currentTarget);
      }}
      className="group flex cursor-pointer flex-col rounded-lg select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
    >
      <SharedCover
        data-transition-cover={coverId}
        layoutId={coverId}
        className={clsx(
          'relative aspect-square overflow-hidden rounded-cover bg-surface-container apple-lockup-shadow',
          selected && selectedCoverClassName,
        )}
      >
        <OnlineMusicCover
          path={playlist.cover}
          provider={provider}
          playlistId={playlist.id}
          className="h-full w-full"
        />
        <div className="cover-reveal absolute inset-0 [--cover-reveal-dim:linear-gradient(to_top,rgb(0_0_0/0.4),transparent)] group-hover:reveal-cover-actions group-focus-within:reveal-cover-actions">
          {!busy && <CardPlayButton variant="cover" onClick={() => onPlay(playlist)} />}
          {!busy && (
            <OnlineCardMenu
              className="absolute bottom-3 right-3"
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
  const gridRef = useRef<HTMLDivElement>(null);
  const { getCardHandlers } = useItemSelection(items, getMusicItemId, gridRef);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: RecentItem }>();
  return (
    <div ref={gridRef}>
      <VirtualizedGrid
        data={playlists}
        itemKey={(_index, playlist) => `${provider}/${playlist.id}`}
        listClassName="grid content-grid-cover"
        listStyle={getSparseGridStyle(width, playlists.length, 20, 'cover')}
        itemContent={(index, playlist) => (
          <OnlinePlaylistCard
            playlist={playlist}
            provider={provider}
            busy={busy}
            onOpen={onOpen}
            onPlay={onPlay}
            onAddToQueue={onAddToQueue}
            selectionHandlers={getCardHandlers(items[index].id, (event) =>
              setContextMenu({ x: event.clientX, y: event.clientY, item: items[index] }),
            )}
          />
        )}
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
