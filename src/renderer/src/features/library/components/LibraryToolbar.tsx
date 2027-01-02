import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { IoPlay } from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import clsx from 'clsx';
import { circleButtonClassName } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import ToolbarGroup from '@/components/layout/ToolbarGroup';

interface LibraryToolbarProps {
  /** Plays everything the page lists; omitted where there is no such action. */
  onPlay?: (shuffle: boolean) => void;
  sortControl: ReactNode;
}

const buttonClassName = clsx(circleButtonClassName, 'size-7');

export default function LibraryToolbar({ onPlay, sortControl }: LibraryToolbarProps) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      {onPlay && (
        <ToolbarGroup>
          <CustomTooltip text={t('common.play')} placement="bottom">
            <button
              type="button"
              aria-label={t('common.play')}
              onClick={() => onPlay(false)}
              className={buttonClassName}
            >
              <IoPlay className="text-[14px]" />
            </button>
          </CustomTooltip>
          <CustomTooltip text={t('common.shuffle')} placement="bottom">
            <button
              type="button"
              aria-label={t('common.shuffle')}
              onClick={() => onPlay(true)}
              className={buttonClassName}
            >
              <ShuffleIcon className="text-[15px]" />
            </button>
          </CustomTooltip>
        </ToolbarGroup>
      )}
      <ToolbarGroup>{sortControl}</ToolbarGroup>
    </div>
  );
}
