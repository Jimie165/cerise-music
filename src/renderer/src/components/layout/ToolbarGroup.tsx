import type { ReactNode } from 'react';
import clsx from 'clsx';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import { usePageAppearance } from '@/hooks/usePageAppearance';
import { pageGlassTone } from '@/utils/liquidGlass';
import { isMac } from '@/utils/platform';

/** On macOS, buttons in the window's toolbar row share a glass capsule; elsewhere they stand alone. */
export default function ToolbarGroup({
  className,
  children,
  ...props
}: {
  className?: string;
  children: ReactNode;
  'data-navigation-capsule'?: boolean;
}) {
  const appearance = usePageAppearance();
  if (!isMac) return children;
  return (
    <div
      {...props}
      data-tauri-drag-region="false"
      data-glass-tone={appearance}
      className={clsx(
        'toolbar-capsule relative isolate flex h-9 shrink-0 items-center gap-1 rounded-full px-1',
        className,
      )}
    >
      <LiquidGlassSurface refraction={8} tone={pageGlassTone(appearance)} />
      {children}
    </div>
  );
}
