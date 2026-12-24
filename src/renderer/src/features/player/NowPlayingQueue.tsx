import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import MoreIcon from '@/components/common/MoreIcon';
import CustomTooltip from '@/components/common/CustomTooltip';
import type { SongMetadata } from '@/types';
import type { QueueContext } from '@/utils/historyContext';
import {
  retryRadioPlayback,
  toggleRadioPlayback,
} from '@/features/online-music/radioPlaybackRuntime';
import QueueSourceLabel from '@/features/player/queue/QueueSourceLabel';
import {
  narrowControlsClipPath,
  useNarrowControlsMaskRef,
  narrowQueueMaskImage,
} from '@/features/player/now-playing/shared/panelMask';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useReducedMotion } from 'framer-motion';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type Modifier,
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { IoClose } from 'react-icons/io5';
import NowPlayingToggleIcon from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import CoverImage from '@/components/common/CoverImage';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import ScrollArea from '@/components/common/ScrollArea';
import OverlayScrollbar from '@/components/common/OverlayScrollbar';
import {
  canNavigateFromQueueContext,
  navigateFromQueueContext,
} from '@/features/player/utils/queueContextNavigation';
import { queueSourceTitle } from '@/utils/historyContext';
import { describeError } from '@/utils/errorMessage';
import { QueueRowMenu, SortableQueueItem } from '@/features/player/queue/SortableQueueItem';
import QueueRowTransition, {
  QUEUE_ENTER_WINDOW_MS,
  QUEUE_EXIT_MS,
} from '@/features/player/queue/QueueRowTransition';
import {
  type QueueEntry,
  splitQueueEntries,
  VIRTUOSO_OVERSCAN,
} from '@/features/player/queue/queueHelpers';

function CurrentQueueRow({
  song,
  onPlay,
  onNavigate,
}: {
  song: SongMetadata;
  onPlay: () => void;
  onNavigate?: () => void;
}) {
  return (
    <section className="pb-4">
      <div
        data-music-context-target
        className="group flex items-center gap-3 rounded-md p-2 hover:bg-on-surface/5"
      >
        <SongCoverOverlay
          song={song}
          isActive
          className="h-12 w-12 rounded-cover-sm"
          onPlay={onPlay}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium leading-relaxed text-primary">
            {song.title}
          </div>
          <div className="truncate text-xs leading-relaxed text-on-surface-variant">
            {song.artist}
          </div>
        </div>
        <div className="p-1 -mr-2 opacity-0 group-hover:opacity-100 has-focus-visible:opacity-100 transition-opacity">
          <QueueRowMenu song={song} appearance="content" onPlay={onPlay} onNavigate={onNavigate} />
        </div>
      </div>
    </section>
  );
}

export interface NowPlayingQueueProps {
  onNavigate?: () => void;
  scrollToTopSignal?: number;
  isOpen?: boolean;
  onUserScrollDirection?: (direction: 'up' | 'down', delta?: number) => void;
  variant?: 'side' | 'narrow' | 'content';
  narrowControlsVisible?: boolean;
  onClose?: () => void;
}

/**
 * 播放队列面板，复用内容区与正在播放页的分区、拖拽和虚拟渲染。
 */
export default function NowPlayingQueue({
  onNavigate,
  scrollToTopSignal,
  isOpen,
  onUserScrollDirection,
  variant = 'side',
  narrowControlsVisible = true,
  onClose,
}: NowPlayingQueueProps) {
  const { t } = useTranslation();
  useEffect(() => {
    window.dispatchEvent(new Event('cerise:history-roots'));
    return () => {
      window.dispatchEvent(new Event('cerise:history-roots'));
    };
  }, [isOpen]);
  const isContent = variant === 'content';
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRefWithMask = useNarrowControlsMaskRef(scrollContainerRef);
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastScrollRequestRef = useRef<{
    isOpen: boolean | undefined;
    signal: number | undefined;
  } | null>(null);
  const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [draggedItemWidth, setDraggedItemWidth] = useState<number | undefined>(undefined);
  const {
    playlist,
    currentSongIndex,
    reorderPlaylist,
    queueContext,
    clearUserQueue,
    removeQueueItem,
  } = useLibraryStore(
    useShallow((state) => ({
      playlist: state.playlist,
      currentSongIndex: state.currentSongIndex,
      reorderPlaylist: state.reorderPlaylist,
      queueContext: state.queueContext,
      clearUserQueue: state.clearUserQueue,
      removeQueueItem: state.removeQueueItem,
    })),
  );
  const { playQueueItem } = usePlaybackActions();
  const currentSong = playlist[currentSongIndex];

  useEffect(() => {
    if (scrollContainerRef.current) {
      setScrollParent(scrollContainerRef.current);
      lastScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }
  }, []);

  useLayoutEffect(() => {
    if (!scrollParent || !virtuosoRef.current) return;
    const previous = lastScrollRequestRef.current;
    lastScrollRequestRef.current = { isOpen, signal: scrollToTopSignal };
    // Activity replays effects when revealed; preserve the retained queue's scroll position.
    if (!isOpen || (previous?.isOpen === isOpen && previous.signal === scrollToTopSignal)) return;
    // 面板仍不可见时由虚拟列表完成一次定位，避免进入动画后再次跳动。
    virtuosoRef.current.scrollToIndex({ index: 0, align: 'start', behavior: 'auto' });
    lastScrollTopRef.current = 0;
  }, [isOpen, scrollParent, scrollToTopSignal]);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  // Split Playlist into:
  // 1. User Queue (is_queue_item = true)
  // 2. Next Up (Context) (is_queue_item = false)
  // filtering only items AFTER currentSongIndex.

  const { queueList, nextFromList } = useMemo(
    () => splitQueueEntries(playlist, currentSongIndex),
    [playlist, currentSongIndex],
  );

  const allQueueEntries = useMemo(() => [...queueList, ...nextFromList], [queueList, nextFromList]);
  const allQueueEntriesRef = useRef(allQueueEntries);
  useLayoutEffect(() => {
    allQueueEntriesRef.current = allQueueEntries;
  }, [allQueueEntries]);

  const reduceMotion = useReducedMotion();
  // 新加入队列的项及加入时间，用于播放进入动画。
  const [enterTimes, setEnterTimes] = useState<ReadonlyMap<string, number>>(() => new Map());
  // 正在播放退出动画、动画结束后才从队列中删除的项。
  const [exitingIds, setExitingIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(
    () =>
      useLibraryStore.subscribe((state, previous) => {
        if (state.playlist === previous.playlist) return;
        const before = splitQueueEntries(previous.playlist, previous.currentSongIndex);
        const after = splitQueueEntries(state.playlist, state.currentSongIndex);
        const afterIds = new Set([...after.queueList, ...after.nextFromList].map(({ id }) => id));
        // 退出中的项若已因播放推进等原因离开列表，不再等待它的动画。
        setExitingIds((current) => {
          const remaining = new Set([...current].filter((id) => afterIds.has(id)));
          return remaining.size === current.size ? current : remaining;
        });
        // 只在列表变长时识别新项：歌曲信息更新会替换对象，但不应被当作新加入。
        if (
          reduceMotion ||
          previous.playlist.length === 0 ||
          state.playlist.length <= previous.playlist.length
        ) {
          return;
        }
        const beforeIds = new Set(
          [...before.queueList, ...before.nextFromList].map(({ id }) => id),
        );
        const added = after.queueList.filter(({ id }) => !beforeIds.has(id));
        if (added.length === 0) return;
        const now = performance.now();
        setEnterTimes((current) => {
          const next = new Map(
            [...current].filter(([, time]) => now - time < QUEUE_ENTER_WINDOW_MS),
          );
          for (const { id } of added) next.set(id, now);
          if (before.queueList.length === 0) next.set('user-header', now);
          return next;
        });
      }),
    [reduceMotion],
  );
  const finishExit = useCallback(
    (id: string) => {
      setExitingIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      const entry = allQueueEntriesRef.current.find((candidate) => candidate.id === id);
      if (entry) removeQueueItem(entry.originalIndex);
    },
    [removeQueueItem],
  );
  // 清空队列：手动加入的项一起播放退出动画，结束后再清空。
  const [clearingQueue, setClearingQueue] = useState(false);
  const clearQueue = useCallback(() => {
    const clear = () => {
      setClearingQueue(false);
      clearUserQueue();
      // 清空后列表变短，保留原滚动位置会停在后续歌曲中间。
      scrollContainerRef.current?.scrollTo({ top: 0 });
    };
    if (reduceMotion) {
      clear();
      return;
    }
    setClearingQueue(true);
    // 按动画时长定时清空：屏幕外未渲染的行没有动画回调可等。
    window.setTimeout(clear, QUEUE_EXIT_MS);
  }, [clearUserQueue, reduceMotion]);
  const isEntryExiting = useCallback(
    (entry: QueueEntry) =>
      exitingIds.has(entry.id) || (clearingQueue && Boolean(entry.song.is_queue_item)),
    [exitingIds, clearingQueue],
  );
  const userQueueExiting =
    queueList.length > 0 && (clearingQueue || queueList.every((entry) => exitingIds.has(entry.id)));
  const hasContextSection = nextFromList.length > 0 || Boolean(queueContext?.radio);
  // 分区标题固定在列表上方：首个分区的标题不进入列表，滚过后续分区的标题后切换为它。
  const sections = useMemo(() => {
    const list: Array<'current' | 'user' | 'context'> = [];
    if (isContent && currentSong) list.push('current');
    if (queueList.length > 0) list.push('user');
    if (hasContextSection) list.push('context');
    return list;
  }, [isContent, currentSong, queueList.length, hasContextSection]);
  const virtualItems = useMemo(() => {
    const items: Array<
      | { kind: 'user-header' }
      | { kind: 'context-header'; source: QueueContext | null }
      | { kind: 'empty' }
      | { kind: 'entry'; entry: QueueEntry }
      | { kind: 'current'; entry: QueueEntry }
    > = [];

    if (sections.includes('current') && currentSong) {
      items.push({
        kind: 'current',
        entry: { id: 'current', song: currentSong, originalIndex: currentSongIndex },
      });
    }
    if (sections.includes('user')) {
      if (sections[0] !== 'user') items.push({ kind: 'user-header' });
      queueList.forEach((entry) => items.push({ kind: 'entry', entry }));
    }
    if (sections.includes('context')) {
      if (sections[0] !== 'context') items.push({ kind: 'context-header', source: queueContext });
      nextFromList.forEach((entry) => items.push({ kind: 'entry', entry }));
    } else if (queueList.length === 0) {
      items.push({ kind: 'empty' });
    }
    return items;
  }, [sections, queueList, nextFromList, currentSong, currentSongIndex, queueContext]);

  // 已完全滚出视口顶部的列表内分区标题数量，对应当前固定显示的分区。
  const [passedHeaders, setPassedHeaders] = useState(0);
  const headerIndices = useMemo(
    () =>
      virtualItems.flatMap((item, index) =>
        item.kind === 'user-header' || item.kind === 'context-header' ? [index] : [],
      ),
    [virtualItems],
  );
  const updatePinnedHeader = useCallback(() => {
    const viewport = scrollContainerRef.current;
    if (!viewport) return;
    const top = viewport.getBoundingClientRect().top;
    const firstVisible = Array.from(viewport.querySelectorAll<HTMLElement>('[data-index]')).find(
      (element) => element.getBoundingClientRect().bottom > top,
    );
    // 快速拖动滚动条时，虚拟列表要到下一次渲染才补上视口顶部的行：此时 DOM 中没有跨过顶边的行，
    // 找到的要么不存在、要么是下方的旧行，据此判断会让标题来回跳，所以保留上一次的结果。
    if (!firstVisible || firstVisible.getBoundingClientRect().top > top) {
      // 分区标题被移除时（如清空队列）保留的结果可能超出现有标题数，否则之后重新出现的首个分区标题无处显示。
      setPassedHeaders((current) => Math.min(current, headerIndices.length));
      return;
    }
    const firstIndex = Number(firstVisible.dataset.index);
    setPassedHeaders(headerIndices.filter((index) => index < firstIndex).length);
  }, [headerIndices]);
  useLayoutEffect(updatePinnedHeader, [updatePinnedHeader]);
  useEffect(() => {
    if (!scrollParent) return;
    scrollParent.addEventListener('scroll', updatePinnedHeader, { passive: true });
    return () => scrollParent.removeEventListener('scroll', updatePinnedHeader);
  }, [scrollParent, updatePinnedHeader]);
  const pinnedSection = sections[Math.min(passedHeaders, sections.length - 1)];

  const allSortableItems = useMemo(
    () => allQueueEntries.map((entry) => entry.id),
    [allQueueEntries],
  );
  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
    const initialRect = event.active.rect.current.initial;
    if (initialRect) {
      setDraggedItemWidth(initialRect.width);
    }
  }, []);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (over && active.id !== over.id) {
      const from = allQueueEntries.find((entry) => entry.id === active.id);
      const to = allQueueEntries.find((entry) => entry.id === over.id);
      if (from && to) reorderPlaylist(from.originalIndex, to.originalIndex);
    }
  };

  const handleDragCancel = useCallback(() => {
    setActiveDragId(null);
  }, []);

  const handlePlay = useCallback(
    (globalIndex: number) => {
      void playQueueItem({
        song: playlist[globalIndex],
        index: globalIndex,
        restartIfCurrent: true,
      }).catch(console.error);
    },
    [playQueueItem, playlist],
  );

  const handleRemove = useCallback(
    (globalIndex: number) => {
      if (reduceMotion) {
        removeQueueItem(globalIndex);
        return;
      }
      const entry = allQueueEntriesRef.current.find(
        (candidate) => candidate.originalIndex === globalIndex,
      );
      if (!entry) return;
      setExitingIds((current) => new Set(current).add(entry.id));
    },
    [reduceMotion, removeQueueItem],
  );

  // Custom modifier to restrict dragging within scroll viewport
  const restrictToQueueViewport: Modifier = ({
    transform,
    draggingNodeRect,
    containerNodeRect,
  }) => {
    if (!draggingNodeRect || !containerNodeRect) return transform;
    const viewportRect = scrollContainerRef.current?.getBoundingClientRect();
    if (!viewportRect) return transform;

    const draggedTop = draggingNodeRect.top + transform.y;
    const draggedBottom = draggingNodeRect.bottom + transform.y;

    let adjustedY = transform.y;

    if (draggedTop < viewportRect.top) {
      adjustedY = transform.y + (viewportRect.top - draggedTop);
    }

    if (draggedBottom > viewportRect.bottom) {
      adjustedY = transform.y - (draggedBottom - viewportRect.bottom);
    }

    return {
      ...transform,
      y: adjustedY,
    };
  };

  const renderUserHeader = useCallback(
    () => (
      <div
        className={clsx(
          'h-10 flex items-center justify-between',
          isContent ? 'px-2' : 'px-[clamp(0.5rem,1.5vw,0.75rem)]',
        )}
      >
        <span
          className={clsx(
            'font-bold',
            isContent
              ? 'text-sm text-on-surface'
              : 'text-[clamp(0.75rem,1.5vw,0.875rem)] text-white',
          )}
        >
          {t('queue.playingNext')}
        </span>
        <button
          onClick={clearQueue}
          className={clsx(
            'font-bold transition-colors',
            isContent
              ? 'text-xs text-on-surface-variant hover:text-primary'
              : 'text-[clamp(0.625rem,1.2vw,0.75rem)] text-white/60 hover:text-white',
          )}
        >
          {t('queue.clear')}
        </button>
      </div>
    ),
    [clearQueue, isContent, t],
  );

  const renderContextHeader = useCallback(
    (source: QueueContext | null) => (
      <div
        className={clsx(
          'flex items-center gap-1 font-bold',
          isContent
            ? 'h-10 px-2 text-sm text-on-surface'
            : 'h-10 px-[clamp(0.5rem,1.5vw,0.75rem)] text-[clamp(0.75rem,1.5vw,0.875rem)] text-white',
        )}
      >
        {source?.radio ? (
          <>
            <CustomTooltip
              text={source.radio.error ? describeError(source.radio.error) : ''}
              disabled={!source.radio.error}
              className="block min-w-0 flex-1"
            >
              <span className="block truncate">
                {source.radio.disabled
                  ? queueSourceTitle(source)
                  : t(
                      source.radio.loading
                        ? 'queue.autoPlayLoading'
                        : source.radio.error
                          ? 'queue.autoPlayFailed'
                          : 'queue.autoPlayOn',
                      { name: queueSourceTitle(source) },
                    )}
              </span>
            </CustomTooltip>
            {source.radio.error && (
              <button
                type="button"
                onClick={retryRadioPlayback}
                className="shrink-0 text-xs cursor-pointer"
              >
                {t('common.retry')}
              </button>
            )}
            <CustomTooltip
              text={source.radio.disabled ? t('queue.turnOnAutoPlay') : t('queue.turnOffAutoPlay')}
            >
              <button
                type="button"
                onClick={toggleRadioPlayback}
                aria-label={
                  source.radio.disabled ? t('queue.turnOnAutoPlay') : t('queue.turnOffAutoPlay')
                }
                aria-pressed={!source.radio.disabled}
                className={clsx(
                  'group/toggle flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full p-1 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2',
                  isContent
                    ? '[&_svg]:opacity-100 hover:opacity-80'
                    : 'text-white [&:hover_svg[data-selected=false]]:opacity-60',
                  isContent && (source.radio.disabled ? 'text-on-surface-variant' : 'text-primary'),
                )}
              >
                <QueueSourceLabel
                  label={
                    source.radio.disabled ? t('queue.turnOnAutoPlay') : t('queue.turnOffAutoPlay')
                  }
                  blend={!isContent}
                  className={clsx(
                    'block',
                    isContent ? 'size-full' : 'size-[clamp(1.25rem,2.5vw,1.5rem)]',
                  )}
                >
                  <NowPlayingToggleIcon
                    selected={!isContent && !source.radio.disabled}
                    icon="autoplay"
                  />
                </QueueSourceLabel>
              </button>
            </CustomTooltip>
          </>
        ) : !onNavigate || !canNavigateFromQueueContext(source) ? (
          <span>{t('queue.continue')}</span>
        ) : (
          <>
            <span className="shrink-0 whitespace-nowrap">{t('queue.from')}</span>
            <QueueSourceLabel
              label={source ? queueSourceTitle(source) : ''}
              blend={!isContent}
              onClick={() => navigateFromQueueContext(source, onNavigate)}
              className={clsx(
                'min-w-0 truncate',
                isContent
                  ? 'text-on-surface'
                  : 'text-white opacity-45 mix-blend-plus-lighter transition-opacity',
                'cursor-pointer hover:underline',
                isContent ? 'hover:text-primary' : 'hover:opacity-35 active:opacity-25',
              )}
            />
          </>
        )}
      </div>
    ),
    [isContent, onNavigate, t],
  );

  const renderVirtualItem = useCallback(
    (_: number, item: (typeof virtualItems)[number]) => {
      if (item.kind === 'current') {
        return (
          <CurrentQueueRow
            key={item.entry.song.path ?? item.entry.song.id}
            song={item.entry.song}
            onPlay={() => handlePlay(item.entry.originalIndex)}
            onNavigate={onNavigate}
          />
        );
      }

      if (item.kind === 'user-header') {
        return (
          <QueueRowTransition enteredAt={enterTimes.get('user-header')} exiting={userQueueExiting}>
            {renderUserHeader()}
          </QueueRowTransition>
        );
      }

      if (item.kind === 'context-header') return renderContextHeader(item.source);

      if (item.kind === 'empty') {
        return (
          <div
            className={clsx(
              'h-20 flex items-center justify-center',
              isContent
                ? 'text-xs text-on-surface-variant'
                : 'text-white/30 text-[clamp(0.6875rem,1.2vw,0.75rem)] italic',
            )}
          >
            {t('queue.empty')}
          </div>
        );
      }

      return (
        <QueueRowTransition
          enteredAt={enterTimes.get(item.entry.id)}
          exiting={isEntryExiting(item.entry)}
          onExited={exitingIds.has(item.entry.id) ? () => finishExit(item.entry.id) : undefined}
        >
          <SortableQueueItem
            id={item.entry.id}
            song={item.entry.song}
            index={item.entry.originalIndex}
            onPlayIndex={handlePlay}
            onRemoveIndex={handleRemove}
            onNavigate={onNavigate}
            appearance={isContent ? 'content' : 'immersive'}
          />
        </QueueRowTransition>
      );
    },
    [
      t,
      handlePlay,
      handleRemove,
      onNavigate,
      isContent,
      renderUserHeader,
      renderContextHeader,
      enterTimes,
      exitingIds,
      isEntryExiting,
      finishExit,
      userQueueExiting,
    ],
  );

  const activeDragEntry = useMemo(() => {
    if (!activeDragId) return null;
    return allQueueEntries.find((entry) => entry.id === activeDragId) || null;
  }, [activeDragId, allQueueEntries]);
  const queueContent = (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
      modifiers={[restrictToVerticalAxis, restrictToQueueViewport]}
      // Only auto-scroll the queue itself; otherwise dnd-kit also scrolls the document and
      // shifts the whole app up.
      autoScroll={{ canScroll: (element) => element === scrollParent }}
    >
      <SortableContext items={allSortableItems} strategy={verticalListSortingStrategy}>
        {scrollParent ? (
          <Virtuoso
            ref={virtuosoRef}
            data={virtualItems}
            defaultItemHeight={isContent ? 68 : 82}
            itemSize={(element) => element.offsetHeight}
            customScrollParent={scrollParent}
            useWindowScroll={false}
            overscan={VIRTUOSO_OVERSCAN}
            className="w-full"
            computeItemKey={(_, item) => {
              if (item.kind === 'entry') return item.entry.id;
              return item.kind;
            }}
            itemContent={renderVirtualItem}
            rangeChanged={updatePinnedHeader}
          />
        ) : (
          <div className="flex flex-col opacity-0" />
        )}
      </SortableContext>

      {typeof document !== 'undefined' &&
        createPortal(
          <DragOverlay>
            {activeDragEntry ? (
              <div
                className="pointer-events-none"
                style={{
                  width: draggedItemWidth ? `${draggedItemWidth}px` : 'auto',
                }}
              >
                <div
                  className={clsx(
                    'group flex items-center rounded-md shadow-xl backdrop-blur-lg backdrop-saturate-220',
                    isContent
                      ? 'gap-3 p-2 border border-(--content-glass-edge) bg-(--content-glass-background)'
                      : 'gap-[clamp(0.5rem,1.5vw,1rem)] px-[clamp(0.5rem,1.5vw,1rem)] py-[clamp(0.375rem,1vw,0.75rem)] bg-white/10',
                  )}
                >
                  <div
                    className={clsx(
                      'relative rounded-cover-sm overflow-hidden shrink-0 bg-neutral-800',
                      isContent && 'w-12 h-12',
                    )}
                    style={
                      isContent
                        ? undefined
                        : {
                            width: 'clamp(2.75rem, 4.25vw, 4.25rem)',
                            height: 'clamp(2.75rem, 4.25vw, 4.25rem)',
                          }
                    }
                  >
                    <CoverImage
                      thumbnail={128}
                      song={activeDragEntry.song}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5 py-1.5">
                    <div
                      className={clsx(
                        'font-medium truncate leading-[1.4]',
                        isContent
                          ? 'text-sm text-on-surface'
                          : 'text-[clamp(0.75rem,1.5vw,1.125rem)] text-white',
                      )}
                    >
                      {activeDragEntry.song.title}
                    </div>
                    <div
                      className={clsx(
                        'truncate leading-[1.4]',
                        isContent
                          ? 'text-xs text-on-surface-variant'
                          : 'text-[clamp(0.625rem,1.2vw,0.875rem)] text-white/60',
                      )}
                    >
                      {activeDragEntry.song.artist}
                    </div>
                  </div>
                  <div
                    className={clsx(
                      'w-8 h-8 flex items-center justify-center -mr-2',
                      isContent ? 'text-on-surface-variant' : 'text-white/50',
                    )}
                  >
                    <MoreIcon />
                  </div>
                </div>
              </div>
            ) : null}
          </DragOverlay>,
          document.body,
        )}
    </DndContext>
  );
  const pinnedHeaderSlot = pinnedSection && (
    <div className="shrink-0" data-queue-blend-frame={isContent ? undefined : ''}>
      {pinnedSection === 'current' ? (
        <h3 className="h-10 px-2 flex items-center text-sm font-bold text-on-surface">
          {t('queue.nowPlaying')}
        </h3>
      ) : pinnedSection === 'user' ? (
        // 收起时下方列表随之上移；清空完成后列表内的下一分区标题恰好接替固定位置。
        <QueueRowTransition enteredAt={enterTimes.get('user-header')} exiting={userQueueExiting}>
          {renderUserHeader()}
        </QueueRowTransition>
      ) : (
        renderContextHeader(queueContext)
      )}
    </div>
  );
  return (
    <div
      data-history-root
      className={clsx(
        'h-full min-h-0 flex flex-col bg-transparent relative overflow-hidden',
        isContent && 'px-3',
      )}
    >
      {/* Fixed Top Header Area */}
      <div
        className={clsx(
          'w-full z-50 shrink-0 flex items-center justify-between',
          isContent ? 'h-14 px-2' : 'h-[clamp(1.75rem,3vw,2rem)] px-[clamp(0.5rem,1.5vw,0.75rem)]',
        )}
      >
        <span
          className={clsx(
            'font-bold',
            isContent
              ? 'border-b-2 border-primary py-2 text-base text-on-surface'
              : 'text-[clamp(0.8125rem,1.4vw,0.9375rem)] text-white',
          )}
        >
          {isContent ? t('queue.title') : t('common.queue')}
        </span>
        {isContent && (
          <button
            onClick={onClose}
            aria-label={t('queue.close')}
            className="grid h-8 w-8 place-items-center rounded-full text-on-surface-variant hover:bg-on-surface/5 hover:text-on-surface transition-colors"
          >
            <IoClose className="text-xl" />
          </button>
        )}
      </div>

      {/* Sortable List */}
      {isContent ? (
        <>
          {pinnedHeaderSlot}
          <ScrollArea viewportRef={scrollContainerRef} className="z-10">
            <div className="pb-6">{queueContent}</div>
          </ScrollArea>
        </>
      ) : (
        <>
          {pinnedHeaderSlot}
          <div className="relative flex-1 min-h-0">
            <div
              ref={scrollContainerRefWithMask}
              data-queue-viewport
              data-queue-blend-frame
              data-queue-variant={variant}
              data-controls-visible={narrowControlsVisible}
              className={clsx(
                'h-full min-h-0 overflow-y-auto overflow-x-hidden relative z-10 block',
                variant === 'narrow' ? 'scrollbar-hidden pr-3' : 'scrollbar-hidden pr-2.5',
                variant === 'narrow' ? (narrowControlsVisible ? 'pb-24' : 'pb-8') : 'pb-24',
              )}
              onWheel={
                variant === 'narrow'
                  ? undefined
                  : (event) =>
                      onUserScrollDirection?.(
                        event.deltaY > 0 ? 'down' : 'up',
                        Math.abs(event.deltaY),
                      )
              }
              onScroll={(event) => {
                const nextScrollTop = event.currentTarget.scrollTop;
                const delta = nextScrollTop - lastScrollTopRef.current;
                if (Math.abs(delta) > 2) {
                  onUserScrollDirection?.(delta > 0 ? 'down' : 'up', Math.abs(delta));
                }
                lastScrollTopRef.current = nextScrollTop;
              }}
              style={{
                overflowAnchor: 'none',
                paddingBottom:
                  variant === 'side'
                    ? '6rem'
                    : narrowControlsVisible
                      ? 'var(--np-controls-fade)'
                      : '2rem',
                // 渐变遮罩不影响命中测试，裁掉完全透明的区域以阻止隐藏行交互。
                ...(variant === 'narrow' && {
                  clipPath: narrowControlsClipPath,
                  maskImage: narrowQueueMaskImage,
                  WebkitMaskImage: narrowQueueMaskImage,
                }),
              }}
            >
              {queueContent}
            </div>
            <OverlayScrollbar
              viewportRef={scrollContainerRef}
              onUserScroll={(delta) =>
                onUserScrollDirection?.(delta > 0 ? 'down' : 'up', Math.abs(delta))
              }
              style={
                variant === 'narrow'
                  ? {
                      bottom: narrowControlsVisible ? 'var(--np-controls-fade)' : '1.5rem',
                    }
                  : { bottom: '4rem' }
              }
            />
          </div>
        </>
      )}
    </div>
  );
}
