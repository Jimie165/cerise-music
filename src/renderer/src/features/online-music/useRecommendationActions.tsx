import type { SongMetadata } from '@/types';
import { useState } from 'react';
import { IoCheckmarkCircle, IoEllipseOutline, IoPlay, IoTrashOutline } from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { AddToPlaylistIcon, AddToQueueIcon } from '@/components/common/PlaylistActionIcons';
import toast from 'react-hot-toast';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { QueueContext } from '@/utils/historyContext';
import type { Highlight, PlayMode } from '@/features/online-music/OnlineRecommendations';
import { errorMessage } from '@/utils/errorMessage';
export const artistsOf = (tracks: { artist: string }[]): string => {
  const names = [...new Set(tracks.map((track) => track.artist).filter(Boolean))];
  return names.length > 3 ? `${names.slice(0, 3).join('、')} 等` : names.join('、');
};
export function useCollectionActions() {
  const { playList, shufflePlay } = usePlaybackActions();
  return (songs: SongMetadata[], context: QueueContext, mode: PlayMode, startIndex = 0) => {
    if (mode === 'add') {
      useAddToPlaylistStore.getState().open(songs, { fromPlaylist: true });
      return;
    }
    if (mode === 'queue') {
      useLibraryStore.getState().addMultipleToNext(songs, true, context);
      toast.success('已加入播放队列');
      return;
    }
    void (
      mode === 'shuffle'
        ? shufflePlay({ songs, context })
        : playList({ songs, context, startIndex })
    ).catch((reason) => toast.error(errorMessage(reason)));
  };
}
export function useHighlightMenu(options?: {
  onRemove?: () => void;
  onSelect?: () => void;
  isSelected?: boolean;
}) {
  const [highlightMenu, setHighlightMenu] = useState<{
    item: Highlight;
    x: number;
    y: number;
  } | null>(null);

  const menu = highlightMenu && (
    <SmartCursorContextMenu
      x={highlightMenu.x}
      y={highlightMenu.y}
      menuGroups={[
        highlightMenu.item.station
          ? [
              {
                id: 'play',
                label: `播放“${highlightMenu.item.title}”`,
                icon: IoPlay,
                onClick: () => highlightMenu.item.play('play'),
              },
            ]
          : [
              {
                id: 'play',
                label: '播放',
                icon: IoPlay,
                onClick: () => highlightMenu.item.play('play'),
              },
              {
                id: 'shuffle',
                label: '随机播放',
                icon: ShuffleIcon,
                onClick: () => highlightMenu.item.play('shuffle'),
              },
              {
                id: 'queue',
                label: '加入播放队列',
                icon: AddToQueueIcon,
                onClick: () => highlightMenu.item.play('queue'),
              },
              {
                id: 'add-to',
                label: '添加到播放列表...',
                icon: AddToPlaylistIcon,
                onClick: () => highlightMenu.item.play('add'),
              },
            ],
        ...(options?.onRemove
          ? [
              [
                {
                  id: 'delete',
                  label: '删除记录',
                  icon: IoTrashOutline,
                  variant: 'danger' as const,
                  onClick: options.onRemove,
                },
              ],
            ]
          : []),
        ...(options?.onSelect
          ? [
              [
                {
                  id: 'select',
                  label: options.isSelected ? '取消选择' : '选择',
                  icon: options.isSelected ? IoCheckmarkCircle : IoEllipseOutline,
                  onClick: options.onSelect,
                },
              ],
            ]
          : []),
      ]}
      onClose={() => setHighlightMenu(null)}
    />
  );
  return { setHighlightMenu, menu };
}
