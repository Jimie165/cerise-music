import clsx from 'clsx';
import { useScrollBlur } from '@/hooks/useScrollBlur';
import ScrollHeaderBackdrop from '@/components/common/ScrollHeaderBackdrop';
import { isMac } from '@/utils/platform';

// 滚动状态只更新标题栏；原生窗口拖动区域必须留在滚动容器外，避免干扰滚轮命中测试。
export default function DetailScrollHeader({ className }: { className?: string }) {
  // On macOS only glass buttons float here, so nothing is drawn until a song list header joins.
  const { isScrolled, topSentinelRef } = useScrollBlur({ enabled: !isMac });

  return (
    <>
      <div ref={topSentinelRef} className="absolute top-0 h-1 w-full pointer-events-none z-0" />
      <div
        data-detail-scroll-header
        className={clsx(
          'sticky top-0 left-0 right-0 h-10 z-60',
          isScrolled ? 'pointer-events-auto' : 'pointer-events-none',
          className,
        )}
      >
        {/* Opacity sits on the backdrop itself: a faded parent would isolate it from the blur. */}
        <ScrollHeaderBackdrop
          className={clsx(
            'page-scroll-header-backdrop min-h-12 bg-surface/60 dark:bg-surface/35 border-b border-outline-variant/10 transition-opacity duration-300',
            isScrolled ? 'opacity-100' : 'opacity-0',
          )}
        />
      </div>
    </>
  );
}
