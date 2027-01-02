import { useTranslation } from 'react-i18next';
import type { ReactNode, Ref } from 'react';
import clsx from 'clsx';
import { IoPlay } from 'react-icons/io5';
import LoadingRing from '@/components/common/LoadingRing';
import { circleButtonClassName, playButtonColors } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { isMac } from '@/utils/platform';

/** The cover beside the title; every detail header draws its own artwork inside this frame. */
export const detailCoverClassName =
  'w-67.5 max-w-full aspect-square rounded-cover-lg shadow-[0_10px_20px_rgba(0,0,0,0.2)] ring-1 ring-black/8 dark:ring-white/8 bg-surface-container overflow-hidden shrink-0 @min-[720px]:self-start';

/** Round icon buttons beside the play button. */
export const detailActionButtonClassName = `${circleButtonClassName} size-9 shrink-0 disabled:opacity-40 disabled:pointer-events-none`;

const playButtonClassName = `${playButtonColors} flex items-center justify-center gap-1.5 h-9 whitespace-nowrap rounded-full text-[14px] font-semibold transition-all active:scale-97 disabled:opacity-40 disabled:pointer-events-none`;

/** Play buttons above the results of a list search, which hides the rest of the header. */
export function DetailPlayButtons({
  disabled,
  onPlay,
  onShuffle,
}: {
  disabled: boolean;
  onPlay: () => void;
  onShuffle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-3 pt-6 pb-4">
      <button
        type="button"
        disabled={disabled}
        onClick={onPlay}
        className={clsx(playButtonClassName, 'flex-1')}
      >
        <IoPlay className="text-[18px]" />
        {t('common.play')}
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onShuffle}
        className={clsx(playButtonClassName, 'flex-1')}
      >
        <ShuffleIcon className="text-[16px]" />
        {t('common.shuffle')}
      </button>
    </div>
  );
}

/** Cover, title and play buttons above a song list, laid out alike for albums and playlists. */
export default function DetailHeader({
  ref,
  className,
  hasToolbar = false,
  cover,
  title,
  subtitle,
  metadata,
  description,
  playing = false,
  disabled = false,
  onPlay,
  onShuffle,
  actions,
  menu,
}: {
  ref?: Ref<HTMLDivElement>;
  className?: string;
  /** The page has a DetailToolbar, which a narrow header leaves room for above its centered cover. */
  hasToolbar?: boolean;
  cover: ReactNode;
  title: string;
  subtitle?: ReactNode;
  metadata?: ReactNode;
  description?: ReactNode;
  /** Playback is being prepared. */
  playing?: boolean;
  disabled?: boolean;
  onPlay: () => void;
  onShuffle: () => void;
  /**
   * Round buttons after play. With them, or in a narrow header, shuffle is round as well and
   * comes before play, the only labelled button.
   */
  actions?: ReactNode;
  /** Button at the far end of the row. */
  menu?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div ref={ref} className="@container">
      <header
        className={clsx(
          'flex flex-col items-center text-center @min-[720px]:flex-row @min-[720px]:items-stretch @min-[720px]:text-left gap-5 @min-[720px]:gap-7 mb-7 pt-6 relative z-10',
          // On macOS the toolbar is above the header.
          hasToolbar && !isMac && '@max-[720px]:pt-14',
          className,
        )}
      >
        {cover}
        <div className="flex w-full flex-col gap-4 min-w-0 flex-1 @min-[720px]:min-h-67.5 @min-[720px]:justify-between @min-[720px]:gap-0 @min-[720px]:w-auto">
          <div className="flex flex-1 flex-col justify-center">
            <h1 className="text-[22px] leading-6.5 @min-[720px]:text-[26px] @min-[720px]:leading-7.5 font-bold text-on-surface wrap-break-word text-balance tracking-[-0.015em]">
              {title}
            </h1>
            {subtitle && (
              <div className="text-[22px] leading-6.5 @min-[720px]:text-[26px] @min-[720px]:leading-7.5 font-normal text-primary wrap-break-word [&_button:hover]:underline [&_a:hover]:underline">
                {subtitle}
              </div>
            )}
            {metadata && (
              <div className="mt-1.5 text-[12px] font-semibold uppercase tracking-[0.02em] text-on-surface-variant flex flex-wrap items-center justify-center @min-[720px]:justify-start gap-1.5">
                {metadata}
              </div>
            )}
            {description && (
              <p className="mt-2.5 text-[13px] leading-[1.45] text-on-surface-variant max-w-xl line-clamp-2 self-center @min-[720px]:self-start">
                {description}
              </p>
            )}
          </div>
          <div
            className={clsx(
              'flex flex-wrap items-center justify-center @min-[720px]:justify-start @min-[720px]:pt-4 w-full [&>.ml-auto]:ml-0 @min-[720px]:[&>.ml-auto]:ml-auto',
              'gap-3',
              !actions && '@min-[720px]:gap-2.5',
            )}
          >
            <CustomTooltip
              text={t('common.shuffle')}
              className={actions ? undefined : '@min-[720px]:hidden'}
            >
              <button
                type="button"
                aria-label={t('common.shuffle')}
                disabled={disabled || playing}
                onClick={onShuffle}
                className={detailActionButtonClassName}
              >
                <ShuffleIcon className="text-[18px]" />
              </button>
            </CustomTooltip>
            <button
              type="button"
              disabled={disabled || playing}
              aria-busy={playing}
              onClick={onPlay}
              className={clsx(
                playButtonClassName,
                'min-w-32.5 px-5',
                !actions && '@min-[720px]:min-w-29',
              )}
            >
              {playing ? <LoadingRing className="size-4.5" /> : <IoPlay className="text-[18px]" />}
              {t('common.play')}
            </button>
            {actions ?? (
              <button
                type="button"
                disabled={disabled || playing}
                onClick={onShuffle}
                className={clsx(playButtonClassName, 'min-w-29 px-4 @max-[720px]:hidden')}
              >
                <ShuffleIcon className="text-[16px]" />
                {t('common.shuffle')}
              </button>
            )}
            {menu}
          </div>
        </div>
      </header>
    </div>
  );
}

/**
 * Buttons in the page's top corner. It shares the header's width, so both turn narrow together.
 * On macOS they stay in the row of the window buttons; the toolbar comes first in the page for that.
 */
export function DetailToolbar({ children }: { children: ReactNode }) {
  if (isMac)
    return (
      <div className="pointer-events-none sticky top-0 z-61 h-0 pr-5">
        <div className="flex h-13 items-center justify-end gap-2 *:pointer-events-auto">
          {children}
        </div>
      </div>
    );
  return (
    <div className="page-content-inset pointer-events-none absolute inset-x-0 top-12 z-50">
      <div className="@container">
        <div className="flex items-center justify-end *:pointer-events-auto">{children}</div>
      </div>
    </div>
  );
}
