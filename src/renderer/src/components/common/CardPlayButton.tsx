import { useTranslation } from 'react-i18next';
import CoverPlaybackIcon from '@/components/common/CoverPlaybackIcon';
import CustomTooltip from '@/components/common/CustomTooltip';

interface CardPlayButtonProps {
  onClick: (e: React.MouseEvent) => void;
  variant?: 'cover' | 'compact';
  className?: string; // Allow custom positioning if needed
}

export default function CardPlayButton({
  onClick,
  className,
  variant = 'cover',
}: CardPlayButtonProps) {
  const { t } = useTranslation();
  const compact = variant === 'compact';
  return (
    <CustomTooltip
      text={t('common.play')}
      className={`${compact ? 'compact-cover-play pointer-events-none absolute inset-0 z-10 bg-black/30 opacity-0 transition-opacity duration-200 group-hover/cover:opacity-100 group-focus-within/cover:opacity-100 motion-reduce:transition-none' : 'absolute bottom-3 left-3 z-10'} ${className || ''}`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick(e);
        }}
        aria-label={t('common.play')}
        className={
          compact
            ? 'pointer-events-auto grid size-8 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset'
            : 'cover-card-button'
        }
      >
        {compact ? (
          <CoverPlaybackIcon />
        ) : (
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M6 4.8c0-1.4 1.5-2.2 2.7-1.5l12 7.2a1.75 1.75 0 0 1 0 3l-12 7.2C7.5 21.4 6 20.6 6 19.2Z" />
          </svg>
        )}
      </button>
    </CustomTooltip>
  );
}
