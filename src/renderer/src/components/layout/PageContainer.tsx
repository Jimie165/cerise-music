import type { ReactNode } from 'react';
import clsx from 'clsx';

interface PageContainerProps {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  hideHeader?: boolean;
  className?: string;
}

export default function PageContainer({
  title,
  actions,
  children,
  hideHeader = false,
  className,
}: PageContainerProps) {
  return (
    <div className={clsx('page-content-inset flex flex-col h-full w-full min-h-0 pb-8', className)}>
      {!hideHeader && (
        <div className="grid grid-cols-[1fr_auto] items-end pt-4 pb-2 mb-5 border-b border-black/[0.1] dark:border-white/[0.1] shrink-0 z-10">
          {title && (
            <h1 className="text-[34px] leading-[1.12] font-bold tracking-[-0.022em] text-on-surface">
              {title}
            </h1>
          )}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}

      <div className="flex-1 min-h-0 relative">{children}</div>
    </div>
  );
}
