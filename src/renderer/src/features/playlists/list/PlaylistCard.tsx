import { useTranslation } from 'react-i18next';
import type { MouseEventHandler, ReactNode } from 'react';
import clsx from 'clsx';
import SharedCover from '@/components/common/SharedCover';

interface PlaylistCardProps {
  name: string;
  historyTarget: string;
  count: number;
  provider?: string;
  coverId: string;
  cover: ReactNode;
  /** The grid is in selection mode, so a click selects instead of opening. */
  selecting?: boolean;
  selected?: boolean;
  onOpen: (element: HTMLDivElement) => void;
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  children?: ReactNode;
}

export default function PlaylistCard({
  name,
  historyTarget,
  count,
  provider,
  coverId,
  cover,
  selecting = false,
  selected = false,
  onOpen,
  onContextMenu,
  children,
}: PlaylistCardProps) {
  const { t } = useTranslation();
  return (
    <div
      data-history-target={historyTarget}
      data-music-context-target={provider ? true : undefined}
      role="presentation"
      onClick={(event) => onOpen(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' '))
          return;
        event.preventDefault();
        onOpen(event.currentTarget);
      }}
      onContextMenu={onContextMenu}
      className={clsx(
        'group relative flex flex-col select-none min-w-0 focus-visible:outline-2 focus-visible:outline-primary',
        !selecting && 'cursor-pointer',
      )}
    >
      <SharedCover
        data-transition-cover={coverId}
        layoutId={coverId}
        className="relative aspect-square overflow-hidden rounded-cover bg-surface-container apple-lockup-shadow"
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
        <div className="mt-px flex items-center gap-2 text-[13px] leading-[1.35] text-on-surface-variant">
          <span className="truncate">
            {provider && provider + ' · '}
            {t('common.songCount', { count })}
          </span>
        </div>
      </div>
    </div>
  );
}
