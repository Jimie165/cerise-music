import { useEffect, useState } from 'react';
import { useThemeStore } from '@/store/useThemeStore';
import { createPortal } from 'react-dom';
import { IoAdd, IoTrashOutline, IoVideocamOutline } from 'react-icons/io5';
import clsx from 'clsx';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { openFileDialog } from '@/services/dialogService';
import CoverImage from '@/components/common/CoverImage';
import CursorContextMenu from '@/components/common/CursorContextMenu';
import CustomTooltip from '@/components/common/CustomTooltip';
import ShelfArrow from '@/components/common/ShelfArrow';
import {
  ARTWORK_KINDS,
  type ArtworkKind,
} from '@/features/library/dialogs/metadata-edit/artworkChanges';
import { getSelectedPath } from '@/utils/dialogSelection';
import type { SongMetadata } from '@/types';
import { resolveMediaPath } from '@/utils/mediaPath';

export interface ArtworkSlot {
  /** 当前显示的文件；静态封面无自定义时为内嵌封面，动态封面未设置时为 null。 */
  path: string | null;
  /** 是否有自定义封面。 */
  custom: boolean;
  removalLocked?: boolean;
  /** 专辑内各歌曲的封面不一致。 */
  mixed?: boolean;
}

const VIDEO_FILTER = { name: 'MP4 视频', extensions: ['mp4'] };
const KINDS: Record<
  ArtworkKind,
  {
    label: string;
    badge: string;
    filter: { name: string; extensions: string[] };
    hint?: string;
  }
> = {
  static: {
    label: '静态封面',
    badge: '静态',
    filter: { name: '图片', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] },
  },
  video: { label: '方形动态封面', badge: '方形动态', filter: VIDEO_FILTER },
  portrait: {
    label: '竖版动态封面',
    badge: '竖版动态',
    filter: VIDEO_FILTER,
    hint: '窄窗口时铺满播放页顶部',
  },
};

interface ArtworkEditorProps {
  song?: SongMetadata;
  readOnly?: boolean;
  actionsContainer: HTMLElement | null;
  artwork: Record<ArtworkKind, ArtworkSlot>;
  missingSongCover?: boolean;
  removeMenuId: string;
  onSelect: (kind: ArtworkKind, path: string) => void;
  onRemove: (kind: ArtworkKind) => void;
  onError: (message: string) => void;
}

// 向后翻页时新页从右侧滑入，向前翻页时从左侧滑入。
const PAGE_SLIDE = {
  enter: (direction: number) => ({ x: `${direction * 100}%` }),
  center: { x: 0 },
  exit: (direction: number) => ({ x: `${-direction * 100}%` }),
};
const PAGE_TRANSITION = { duration: 0.4, ease: [0.32, 0.72, 0, 1] } as const;
// 竖版页的预览框变为 3:4，与翻页同步伸缩。
const FRAME_TRANSITION =
  'transition-[aspect-ratio,width] duration-[400ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none';

interface MenuPosition {
  kind: ArtworkKind;
  x: number;
  y: number;
}

function useMediaUrl(path: string | null) {
  const [resolved, setResolved] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    void resolveMediaPath(path)
      .then((url) => {
        if (!cancelled && url) setResolved({ path, url });
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error(error);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);
  return path && resolved?.path === path ? resolved.url : null;
}

export default function ArtworkEditor({
  song,
  readOnly = false,
  actionsContainer,
  artwork,
  missingSongCover = false,
  removeMenuId,
  onSelect,
  onRemove,
  onError,
}: ArtworkEditorProps) {
  const [page, setPage] = useState(() => ({
    kind: ARTWORK_KINDS.find((kind) => kind !== 'static' && artwork[kind].path) ?? 'static',
    direction: 1,
  }));
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const [failedVideo, setFailedVideo] = useState<string | null>(null);
  const videoUrls = {
    video: useMediaUrl(artwork.video.path),
    portrait: useMediaUrl(artwork.portrait.path),
  };
  const reduceMotion = useReducedMotion();
  const videoCoversEnabled = useThemeStore((state) => state.videoCoversEnabled);
  const showVideoPages = videoCoversEnabled && Boolean(artwork.static.path);
  const kinds = showVideoPages ? ARTWORK_KINDS : (['static'] as const);
  const kind = showVideoPages ? page.kind : 'static';
  const { direction } = page;
  const slot = artwork[kind];
  const canRemove = !readOnly && slot.custom && !slot.removalLocked;
  if (menuPosition && (!canRemove || menuPosition.kind !== kind)) setMenuPosition(null);
  const addLocked = kind !== 'static' && missingSongCover;
  const removeHint = videoCoversEnabled
    ? '请先移除动态封面'
    : '请先开启“显示动态封面”并移除动态封面';
  const index = ARTWORK_KINDS.indexOf(kind);
  const ratio = kind === 'portrait' ? 3 / 4 : 1;
  const showKind = !readOnly && showVideoPages;
  const showLabels = showKind || slot.mixed;

  const showPage = (target: ArtworkKind) =>
    setPage({ kind: target, direction: ARTWORK_KINDS.indexOf(target) > index ? 1 : -1 });

  const handleSelect = async () => {
    try {
      const selected = await openFileDialog({ multiple: false, filters: [KINDS[kind].filter] });
      const selectedPath = getSelectedPath(selected);
      if (selectedPath) {
        onSelect(kind, selectedPath);
        onError('');
      }
    } catch (error) {
      console.error('Failed to select artwork', error);
      onError('选择封面失败');
    }
  };

  const handleRemove = () => {
    onRemove(kind);
    setMenuPosition(null);
    onError('');
  };

  const actions = (
    <div className="flex items-center gap-2">
      <CustomTooltip disabled={!addLocked} text="请先设置静态封面">
        <button
          disabled={addLocked}
          type="button"
          onClick={() => {
            void handleSelect().catch(console.error);
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-[15px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:pointer-events-none disabled:opacity-40"
        >
          <IoAdd className="text-[24px]" />
          添加封面
        </button>
      </CustomTooltip>
      {slot.custom && (
        <CustomTooltip disabled={canRemove} text={removeHint}>
          <button
            type="button"
            disabled={!canRemove}
            onClick={handleRemove}
            className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-[15px] font-medium text-red-500 transition-colors hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-300 disabled:pointer-events-none disabled:opacity-40"
          >
            <IoTrashOutline className="text-[20px]" />
            移除封面
          </button>
        </CustomTooltip>
      )}
    </div>
  );

  // 悬停封面时显示翻页箭头。
  const pageArrow = (target: ArtworkKind | undefined, next: boolean) =>
    target && (
      <ShelfArrow
        direction={next ? 'next' : 'previous'}
        aria-label={`显示${KINDS[target].label}`}
        onClick={() => showPage(target)}
        className={clsx(
          'absolute top-1/2 -translate-y-1/2 opacity-0 transition-opacity duration-150 [--shelf-arrow-height:40px] [--shelf-arrow-width:20px] group-hover:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none',
          next ? 'right-1.5' : 'left-1.5',
        )}
      />
    );

  const videoPage = (target: 'video' | 'portrait') => {
    const url = videoUrls[target];
    if (url && url !== failedVideo) {
      return (
        <video
          key={url}
          src={url}
          autoPlay
          muted
          loop
          playsInline
          aria-label={`${KINDS[target].label}预览`}
          className="h-full w-full object-cover"
          onError={() => {
            setFailedVideo(url);
            onError(`无法预览此${KINDS[target].label}`);
          }}
        />
      );
    }
    // 只设置了一种动态封面时，播放页会用它代替另一种。
    const other = target === 'video' ? 'portrait' : 'video';
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
        <IoVideocamOutline
          aria-label={`未设置${KINDS[target].label}`}
          className="text-6xl text-on-surface-variant/40"
        />
        {artwork[other].path && (
          <span className="text-sm text-on-surface-variant">
            {target === 'video' ? '将从竖版裁切显示' : '将使用方形动态封面'}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center-safe overflow-y-auto pb-6">
      <div
        className={clsx(
          'max-h-115 max-w-full shrink-0',
          showLabels ? 'h-[min(90%,calc(100%-2rem))]' : 'h-[90%]',
          FRAME_TRANSITION,
        )}
        style={{ aspectRatio: ratio }}
      >
        <div
          className="group relative mx-auto h-full max-h-full w-full overflow-hidden rounded-cover-lg border border-(--dialog-outline-color) bg-on-surface/5 shadow-sm"
          onContextMenu={(event) => {
            event.preventDefault();
            if (canRemove) {
              setMenuPosition({ kind, x: event.clientX, y: event.clientY });
            }
          }}
        >
          <AnimatePresence initial={false} custom={direction}>
            <motion.div
              key={kind}
              custom={direction}
              variants={PAGE_SLIDE}
              initial="enter"
              animate="center"
              exit="exit"
              transition={reduceMotion ? { duration: 0 } : PAGE_TRANSITION}
              className="absolute inset-0"
            >
              {kind === 'static' ? (
                <CoverImage
                  song={song}
                  src={slot.path}
                  className="h-full w-full"
                  iconClassName="text-6xl"
                  thumbnail={false}
                  fallbackToSongCover={false}
                />
              ) : (
                videoPage(kind)
              )}
            </motion.div>
          </AnimatePresence>
          {!readOnly && pageArrow(kinds[index - 1], false)}
          {!readOnly && pageArrow(kinds[index + 1], true)}
        </div>
      </div>

      {showLabels && (
        <div className="mt-2 flex w-[min(460px,100%)] shrink-0 items-center justify-between gap-2">
          {showKind && (
            <CustomTooltip text={KINDS[kind].hint ?? ''} disabled={!KINDS[kind].hint}>
              <span className="rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
                {KINDS[kind].badge}
              </span>
            </CustomTooltip>
          )}
          {slot.mixed && (
            <span className="ml-auto rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
              多个封面
            </span>
          )}
        </div>
      )}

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
