import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { IoCheckmark } from 'react-icons/io5';
import { audioQualityLabel } from '@/features/online-music/audioQuality';
import type { OnlineQuality } from '@/features/online-music/types';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { usePlayerStore } from '@/store/usePlayerStore';

interface SongQualityFieldsProps {
  value: OnlineQuality | 'default';
  changing: boolean;
  onChange: (quality: OnlineQuality | 'default') => void;
}

const qualityLabels = {
  standard: 'settings.online.highEfficiency',
  high: 'settings.online.highQuality',
  lossless: 'settings.online.lossless',
  hires: 'settings.online.hiResLossless',
} as const;

export default function SongQualityFields({ value, changing, onChange }: SongQualityFieldsProps) {
  const { t } = useTranslation();
  const defaultQuality = useOnlineMusicSettings((state) => state.quality);
  const actualQuality = usePlayerStore((state) =>
    state.isAudioLoaded ? state.audioQuality : null,
  );
  const playingTitle = usePlayerStore((state) =>
    state.isAudioLoaded ? state.metadata?.title : null,
  );
  const options = [
    {
      value: 'default',
      label: t('songQuality.useDefault'),
      description: t('songQuality.currentDefault', { quality: t(qualityLabels[defaultQuality]) }),
    },
    {
      value: 'standard',
      label: t('settings.online.highEfficiency'),
      description: 'MP3 128 kbps',
    },
    {
      value: 'high',
      label: t('settings.online.highQuality'),
      description: 'MP3 320 kbps',
    },
    {
      value: 'lossless',
      label: t('settings.online.lossless'),
      description: t('songQuality.losslessInfo'),
    },
    {
      value: 'hires',
      label: t('settings.online.hiResLossless'),
      description: t('songQuality.hiResInfo'),
    },
  ] satisfies Array<{
    value: OnlineQuality | 'default';
    label: string;
    description: string;
  }>;

  return (
    <div className="space-y-5 py-1 text-on-surface">
      <section
        aria-label={t('songQuality.current')}
        className="rounded-2xl border border-(--dialog-outline-color) bg-on-surface/3 px-4 py-3.5"
      >
        <p className="truncate text-xs text-on-surface-variant">
          {t('songQuality.nowPlaying')}
          {playingTitle ? ` · ${playingTitle}` : ''}
        </p>
        <p aria-live="polite" className="mt-1 wrap-break-word text-sm font-medium">
          {changing
            ? t('songQuality.changing')
            : actualQuality
              ? audioQualityLabel(actualQuality)
              : playingTitle
                ? t('songQuality.unavailable')
                : t('songQuality.notPlaying')}
        </p>
      </section>

      <fieldset disabled={changing} aria-describedby="song-quality-help" className="min-w-0">
        <legend className="mb-2.5 px-1 text-[13px] font-medium text-on-surface-variant">
          {t('songQuality.title')}
        </legend>
        <div className="overflow-hidden rounded-2xl border border-(--dialog-outline-color) bg-on-surface/3">
          {options.map((option, index) => {
            const selected = value === option.value;
            return (
              <label
                key={option.value}
                className={clsx(
                  'group relative flex items-center gap-3.5 px-4 py-3 transition-colors',
                  changing ? 'cursor-wait' : 'cursor-pointer hover:bg-on-surface/5',
                  selected && 'bg-primary/5',
                )}
              >
                {index > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-4 top-0 h-px bg-(--dialog-divider-color)"
                  />
                )}
                <input
                  type="radio"
                  name="song-online-quality"
                  value={option.value}
                  checked={selected}
                  onChange={() => onChange(option.value)}
                  className="peer sr-only"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span className="mt-0.5 block text-xs leading-5 text-on-surface-variant">
                    {option.description}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={clsx(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-primary',
                    selected
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline-variant',
                  )}
                >
                  {selected && <IoCheckmark className="text-sm" />}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <p id="song-quality-help" className="px-1 text-xs leading-5 text-on-surface-variant">
        {t('songQuality.info')}
      </p>
    </div>
  );
}
