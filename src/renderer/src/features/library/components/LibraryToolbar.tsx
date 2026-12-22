import type { ReactNode } from 'react';
import { IoPlay } from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import clsx from 'clsx';
import { circleButtonClassName } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';

interface LibraryToolbarProps {
  /** Plays everything the page lists; omitted where there is no such action. */
  onPlay?: (shuffle: boolean) => void;
  sortControl: ReactNode;
}

const buttonClassName = clsx(circleButtonClassName, 'size-7');

export default function LibraryToolbar({ onPlay, sortControl }: LibraryToolbarProps) {
  return (
    <div className="flex items-center gap-2">
      {onPlay && (
        <>
          <CustomTooltip text="播放" placement="bottom">
            <button
              type="button"
              aria-label="播放"
              onClick={() => onPlay(false)}
              className={buttonClassName}
            >
              <IoPlay className="text-[14px]" />
            </button>
          </CustomTooltip>
          <CustomTooltip text="随机播放" placement="bottom">
            <button
              type="button"
              aria-label="随机播放"
              onClick={() => onPlay(true)}
              className={buttonClassName}
            >
              <ShuffleIcon className="text-[15px]" />
            </button>
          </CustomTooltip>
        </>
      )}
      {sortControl}
    </div>
  );
}
