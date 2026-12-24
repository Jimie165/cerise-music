import { useTranslation } from 'react-i18next';
import { IoChevronBack } from 'react-icons/io5';
import { usePageAppearance } from '@/hooks/usePageAppearance';
import { pageGlassTone } from '@/utils/liquidGlass';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import { useNavigationStore } from '@/store/useNavigationStore';

export default function ContentBackButton({ left, onBack }: { left: number; onBack: () => void }) {
  const { t } = useTranslation();
  const canGoBack = useNavigationStore(
    ({ mainHistory, hasOverlay, activePlaylistDetail }) =>
      mainHistory.length > 0 ||
      hasOverlay ||
      (activePlaylistDetail !== null && !activePlaylistDetail.root),
  );
  const appearance = usePageAppearance();
  if (!canGoBack) return null;
  return (
    <button
      type="button"
      aria-label={t('common.back')}
      data-tauri-drag-region="false"
      data-glass-tone={appearance}
      onClick={onBack}
      style={{ left }}
      className="content-back-button absolute top-3 z-96 isolate flex size-7 items-center justify-center rounded-full text-on-surface after:absolute after:inset-0 after:-z-1 after:rounded-full after:transition-colors hover:after:bg-on-surface/8 focus-visible:outline-2 focus-visible:outline-primary"
    >
      <LiquidGlassSurface refraction={8} tone={pageGlassTone(appearance)} />
      <IoChevronBack className="text-lg" />
    </button>
  );
}
