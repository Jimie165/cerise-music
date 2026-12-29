import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import clsx from 'clsx';
import ScrollHeaderBackdrop from '@/components/common/ScrollHeaderBackdrop';
import { useScrollBlur } from '@/hooks/useScrollBlur';

interface PageContainerProps {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  hideHeader?: boolean;
  /** 资料库类页面使用紧凑标题栏：位于窗口标题栏下方，标题靠左吸顶，操作靠右。 */
  compactHeader?: boolean;
  /** 紧凑标题栏中间区域的自定义内容，例如搜索框；提供时代替左侧的标题。 */
  headerCenter?: ReactNode;
  headerDivider?: boolean;
  className?: string;
}

export default function PageContainer({
  title,
  actions,
  children,
  hideHeader = false,
  compactHeader = false,
  headerCenter,
  headerDivider = true,
  className,
}: PageContainerProps) {
  useEffect(() => {
    window.dispatchEvent(new Event('cerise:history-roots'));
    return () => {
      window.dispatchEvent(new Event('cerise:history-roots'));
    };
  }, []);
  const { isScrolled, topSentinelRef } = useScrollBlur({ enabled: compactHeader });
  const rootRef = useRef<HTMLDivElement>(null);
  const compact = compactHeader && !hideHeader;
  // The page background and scrollbar outside this container make room for the compact header.
  useLayoutEffect(() => {
    const viewport = compact && rootRef.current?.closest('[data-scroll-viewport]');
    if (!viewport) return;
    viewport.setAttribute('data-compact-page', '');
    return () => viewport.removeAttribute('data-compact-page');
  }, [compact]);

  return (
    <div
      ref={rootRef}
      data-history-root
      className={clsx('page-content-inset flex flex-col h-full w-full min-h-0', className)}
    >
      {!hideHeader &&
        (compactHeader ? (
          <>
            <div
              ref={topSentinelRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 h-1 w-full"
            />
            <div
              data-compact-page-header
              className="sticky top-10 z-61 mt-2 grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3"
            >
              <ScrollHeaderBackdrop
                className={clsx(
                  'page-scroll-header-backdrop -top-10 bg-surface/60 transition-opacity duration-300 dark:bg-surface/35',
                  isScrolled ? 'opacity-100' : 'opacity-0',
                )}
              />
              {headerCenter ? (
                <>
                  <div />
                  {headerCenter}
                </>
              ) : (
                title && (
                  <h1 className="col-span-2 truncate text-[20px] font-bold tracking-[-0.015em] text-on-surface">
                    {title}
                  </h1>
                )
              )}
              <div
                data-compact-page-actions
                className="col-start-3 flex items-center justify-end gap-1"
              >
                {actions}
              </div>
            </div>
          </>
        ) : (
          <div
            className={clsx(
              'grid grid-cols-[1fr_auto] items-end pt-4 pb-2 mb-5 shrink-0 z-10',
              headerDivider && 'border-b border-black/10 dark:border-white/10',
            )}
          >
            {title && (
              <h1 className="text-[34px] leading-[1.12] font-bold tracking-[-0.022em] text-on-surface">
                {title}
              </h1>
            )}
            {actions && <div className="flex items-center gap-2">{actions}</div>}
          </div>
        ))}

      <div className="flex-1 min-h-0 relative">{children}</div>
    </div>
  );
}
