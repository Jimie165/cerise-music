import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IoAdd, IoTrashOutline } from 'react-icons/io5';
import { openFileDialog } from '@/services/dialogService';
import CoverImage from '@/components/common/CoverImage';
import CursorContextMenu from '@/components/common/CursorContextMenu';
import { getSelectedPath } from '@/utils/dialogSelection';
import type { SongMetadata } from '@/types';
import { isVideoArtwork, resolveMediaPath } from '@/utils/mediaPath';

interface ArtworkEditorProps {
  song?: SongMetadata;
  readOnly?: boolean;
  actionsContainer?: HTMLElement | null;
  coverPath: string | null;
  hasCustomArtwork: boolean;
  hasMixedCovers?: boolean;
  removeMenuId: string;
  onSelect: (path: string) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}

interface MenuPosition {
  x: number;
  y: number;
}

export default function ArtworkEditor({
  song,
  readOnly = false,
  actionsContainer,
  coverPath,
  hasCustomArtwork,
  hasMixedCovers = false,
  removeMenuId,
  onSelect,
  onRemove,
  onError,
}: ArtworkEditorProps) {
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const [preview, setPreview] = useState<{ path: string; url: string } | null>(null);
  const isVideo = isVideoArtwork(coverPath);
  const previewUrl = isVideo && preview?.path === coverPath ? preview?.url : null;

  useEffect(() => {
    if (!coverPath || !isVideo) return;
    let cancelled = false;
    void resolveMediaPath(coverPath)
      .then((url) => {
        if (!cancelled && url) setPreview({ path: coverPath, url });
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error(error);
      });
    return () => {
      cancelled = true;
    };
  }, [coverPath, isVideo]);

  const handleSelect = async () => {
    try {
      const selected = await openFileDialog({
        multiple: false,
        filters: [
          {
            name: '封面图片或 MP4 视频',
            extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4'],
          },
        ],
      });
      const selectedPath = getSelectedPath(selected);
      if (selectedPath) {
        onSelect(selectedPath);
        onError('');
      }
    } catch (error) {
      console.error('Failed to select artwork', error);
      onError('选择封面失败');
    }
  };

  const handleRemove = () => {
    onRemove();
    setMenuPosition(null);
    onError('');
  };

  const actions = (
    <div
      className={
        actionsContainer !== undefined
          ? 'flex items-center gap-2'
          : 'mt-4 flex items-center justify-between'
      }
    >
      {hasCustomArtwork ? (
        <button
          type="button"
          onClick={handleRemove}
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-[15px] font-medium text-red-500 transition-colors hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-300"
        >
          <IoTrashOutline className="text-[20px]" />
          移除封面
        </button>
      ) : (
        <div />
      )}
      <button
        type="button"
        onClick={() => {
          void handleSelect().catch(console.error);
        }}
        className={`inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-[15px] font-medium text-primary transition-colors hover:bg-primary/10 ${actionsContainer !== undefined ? 'order-first' : ''}`}
      >
        <IoAdd className="text-[24px]" />
        添加封面
      </button>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center">
      <div
        className={
          actionsContainer !== undefined
            ? 'aspect-square h-[90%] max-h-115 max-w-full'
            : 'w-[min(430px,100%)]'
        }
      >
        <div
          className="relative aspect-square max-h-full overflow-hidden rounded-lg border border-(--dialog-outline-color) bg-on-surface/5 shadow-sm"
          onContextMenu={(event) => {
            event.preventDefault();
            if (!readOnly && hasCustomArtwork) {
              setMenuPosition({ x: event.clientX, y: event.clientY });
            }
          }}
        >
          {previewUrl ? (
            <video
              key={previewUrl}
              src={previewUrl}
              autoPlay
              muted
              loop
              playsInline
              aria-label="视频封面预览"
              className="h-full w-full object-cover"
              onError={() => {
                setPreview(null);
                onError('无法预览此视频封面');
              }}
            />
          ) : (
            <CoverImage
              song={song}
              src={isVideo ? song?.embedded_cover_path : coverPath}
              className="h-full w-full"
              iconClassName="text-6xl"
              thumbnail={false}
              fallbackToSongCover={false}
            />
          )}
          {hasMixedCovers && (
            <span className="absolute right-3 top-3 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
              多个封面
            </span>
          )}
        </div>
        {!readOnly && actionsContainer === undefined && actions}
      </div>

      {!readOnly && actionsContainer && createPortal(actions, actionsContainer)}

      {menuPosition && (
        <CursorContextMenu
          x={menuPosition.x}
          y={menuPosition.y}
          onClose={() => setMenuPosition(null)}
          menuGroups={[
            [
              {
                id: removeMenuId,
                label: '移除封面',
                icon: IoTrashOutline,
                variant: 'danger',
                onClick: handleRemove,
              },
            ],
          ]}
        />
      )}
    </div>
  );
}
