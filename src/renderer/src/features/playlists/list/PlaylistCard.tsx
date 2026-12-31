import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import SharedCover from '@/components/common/SharedCover';
import { selectedCoverClassName, type useItemSelection } from '@/hooks/useItemSelection';

interface PlaylistCardProps {
  name: string;
  historyTarget: string;
  count: number;
  provider?: string;
  coverId: string;
  cover: ReactNode;
  selected?: boolean;
  onOpen: (element: HTMLDivElement) => void;
  selectionHandlers?: ReturnType<ReturnType<typeof useItemSelection>['getCardHandlers']>;
  children?: ReactNode;
}

export default function PlaylistCard({
  name,
  historyTarget,
  count,
  provider,
  coverId,
  cover,
  selected = false,
  onOpen,
  selectionHandlers,
  children,
}: PlaylistCardProps) {
  const { t } = useTranslation();
  return (
    <div
      data-history-target={historyTarget}
      data-music-context-target
      role="presentation"
      {...selectionHandlers}
      onClick={(event) => onOpen(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' '))
          return;
        event.preventDefault();
        onOpen(event.currentTarget);
      }}
      className="group relative flex flex-col select-none min-w-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
    >
      <SharedCover
        data-transition-cover={coverId}
        layoutId={coverId}
        className={clsx(
          'relative aspect-square overflow-hidden rounded-cover bg-surface-container apple-lockup-shadow',
          selected && selectedCoverClassName,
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
