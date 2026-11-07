import type { MouseEventHandler, ReactNode } from 'react';
import clsx from 'clsx';
import SharedCover from '@/components/common/SharedCover';

interface PlaylistCardProps {
  name: string;
  historyTarget: string;
  count: number;
  coverId: string;
  cover: ReactNode;
  selected?: boolean;
  onOpen: (element: HTMLDivElement) => void;
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  children?: ReactNode;
}

export default function PlaylistCard({
  name,
  historyTarget,
  count,
  coverId,
  cover,
  selected = false,
  onOpen,
  onContextMenu,
  children,
}: PlaylistCardProps) {
  return (
    <div
      data-history-target={historyTarget}
      role="presentation"
      onClick={(event) => onOpen(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' '))
          return;
        event.preventDefault();
        onOpen(event.currentTarget);
      }}
      onContextMenu={onContextMenu}
      className="group relative flex cursor-pointer flex-col select-none min-w-0 focus-visible:outline-2 focus-visible:outline-primary"
    >
      <SharedCover
        data-transition-cover={coverId}
        layoutId={coverId}
        className={clsx(
          'relative aspect-square overflow-hidden rounded-[8px] bg-surface-container apple-lockup-shadow',
          selected && 'ring-2 ring-primary',
        )}
      >
        {cover}
        {children}
      </SharedCover>
      <div className="mt-1.5 flex flex-col min-w-0">
        <h3
          className={clsx(
            'truncate text-[13px] leading-[1.35]',
            selected ? 'text-primary font-medium' : 'text-on-surface font-normal',
          )}
        >
          {name}
        </h3>
        <div className="mt-[1px] flex items-center gap-2 text-[13px] leading-[1.35] text-on-surface-variant">
          <span>{count} 首歌曲</span>
        </div>
      </div>
    </div>
  );
}
