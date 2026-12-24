import { useTranslation } from 'react-i18next';
import { IoMusicalNote, IoDocumentOutline, IoCloudOutline } from 'react-icons/io5';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';

interface EmptyStateProps {
  onOpenFile: () => void;
}

export default function EmptyState({ onOpenFile }: EmptyStateProps) {
  const { t } = useTranslation();
  const navigate = useNavigationStore((state) => state.navigate);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);

  return (
    <div className="flex flex-col items-center justify-center py-24 px-6 text-center">
      <IoMusicalNote className="mb-3 text-[56px] text-on-surface-variant/45" aria-hidden="true" />
      <h3 className="text-[22px] leading-7 font-bold tracking-[-0.015em] text-on-surface">
        {t('home.emptyTitle')}
      </h3>
      <p className="mt-1.5 max-w-sm text-[15px] leading-5 text-on-surface-variant">
        {t('home.emptyInfo')}
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onOpenFile}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-5 text-[14px] font-semibold text-on-primary hover:opacity-90 active:scale-98 transition-all"
        >
          <IoDocumentOutline className="text-[16px]" />
          <span>{t('home.openFile')}</span>
        </button>
        {onlineEnabled && (
          <button
            type="button"
            onClick={() => navigate('online-music')}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-on-surface/[0.06] dark:bg-white/[0.08] px-5 text-[14px] font-semibold text-primary hover:bg-on-surface/[0.10] dark:hover:bg-white/[0.12] transition-colors"
          >
            <IoCloudOutline className="text-[16px]" />
            <span>{t('home.exploreOnline')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
