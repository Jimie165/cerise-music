import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import clsx from 'clsx';
import ScrollHeaderBackdrop from '@/components/common/ScrollHeaderBackdrop';
import { useScrollBlur } from '@/hooks/useScrollBlur';
import { selectCanGoBack, useNavigationStore } from '@/store/useNavigationStore';
import { isMac } from '@/utils/platform';
import { useCompactNavigation } from '@/hooks/useCompactNavigation';

interface PageContainerProps {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  hideHeader?: boolean;
  /** 资料库类页面使用紧凑标题栏，标题靠左吸顶，操作靠右：macOS 上与窗口按钮同一行，其他系统在窗口标题栏下方。 */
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
  const canGoBack = useNavigationStore(selectCanGoBack);
  const compactNavigation = useCompactNavigation();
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
              className={clsx(
                'sticky z-61 grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3',
                isMac ? 'top-0 -mt-8 mb-2 h-13' : 'top-10 mt-2 h-11',
              )}
            >
              <ScrollHeaderBackdrop
                className={clsx(
                  'page-scroll-header-backdrop transition-opacity duration-300',
                  isMac
                    ? 'window-scroll-edge -bottom-7'
                    : '-top-10 bg-surface/60 dark:bg-surface/35',
                  isScrolled ? 'opacity-100' : 'opacity-0',
                )}
              />
              {headerCenter ? (
                <>
                  <div />
                  {headerCenter}
                </>
              ) : (
                title &&
                !compactNavigation && (
                  <h1
                    className={clsx(
                      'col-span-2 truncate text-[20px] font-bold tracking-[-0.015em] text-on-surface',
                      // Clears the back button in the same row.
                      isMac && canGoBack && 'pl-7',
                    )}
                  >
                    {title}
                  </h1>
                )
              )}
              <div
                data-compact-page-actions
                data-tauri-drag-region={isMac ? 'false' : undefined}
                className={clsx(
                  'col-start-3 flex items-center justify-end',
                  isMac ? 'gap-2' : 'gap-1',
                )}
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
              // Up into the row of the window buttons, unless the compact navigation takes it.
              isMac && !compactNavigation && '-mt-10',
              isMac && canGoBack && !compactNavigation && '@max-[640px]:pl-4',
            )}
          >
            {title && (
              <h1 className="text-[34px] leading-[1.12] font-bold tracking-[-0.022em] text-on-surface">
                {title}
              </h1>
            )}
            {actions && (
              <div
                data-tauri-drag-region={isMac ? 'false' : undefined}
                className="flex items-center gap-2"
              >
                {actions}
              </div>
            )}
          </div>
        ))}

      <div className="flex-1 min-h-0 relative">{children}</div>
    </div>
  );
}
