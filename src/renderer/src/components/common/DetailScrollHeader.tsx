import clsx from 'clsx';
import { useScrollBlur } from '@/hooks/useScrollBlur';
import ScrollHeaderBackdrop from '@/components/common/ScrollHeaderBackdrop';

// 滚动状态只更新标题栏；原生窗口拖动区域必须留在滚动容器外，避免干扰滚轮命中测试。
export default function DetailScrollHeader({ className }: { className?: string }) {
  const { isScrolled, topSentinelRef } = useScrollBlur();

  return (
    <>
      <div ref={topSentinelRef} className="absolute top-0 h-1 w-full pointer-events-none z-0" />
      <div
        data-detail-scroll-header
        className={clsx(
          'sticky top-0 left-0 right-0 h-10 z-60 transition-all duration-300',
          isScrolled ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none',
          className,
        )}
      >
        <ScrollHeaderBackdrop className="bg-surface/60 dark:bg-surface/35 border-b border-outline-variant/10" />
      </div>
    </>
  );
}
