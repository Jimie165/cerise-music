import { Activity, useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import ScrollArea from '@/components/common/ScrollArea';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { pageMotion } from '@/utils/viewTransition';

export default function RetainedMediaPage({
  active,
  suspended = false,
  children,
  scrollKey,
  onExitComplete,
}: {
  active: boolean;
  suspended?: boolean;
  children: ReactNode;
  scrollKey: number | undefined;
  onExitComplete?: () => void;
}) {
  const [retainedScrollKey, setRetainedScrollKey] = useState(scrollKey);
  if (scrollKey !== undefined && scrollKey !== retainedScrollKey) setRetainedScrollKey(scrollKey);
  const [visited, setVisited] = useState(active);
  const [exited, setExited] = useState(!active);
  if (active && !visited) setVisited(true);
  if (active && exited) setExited(false);
  useEffect(() => {
    window.dispatchEvent(new Event('cerise:history-roots'));
    return () => {
      window.dispatchEvent(new Event('cerise:history-roots'));
    };
  }, [visited]);
  if (!visited) return null;

  return (
    <motion.div
      data-history-root
      data-retained-media-page
      initial={pageMotion.initial}
      variants={{ enter: pageMotion.animate, leave: pageMotion.exit }}
      animate={active ? 'enter' : 'leave'}
      transition={pageMotion.transition}
      onAnimationComplete={(definition) => {
        if (definition === 'leave' && !active) {
          setExited(true);
          onExitComplete?.();
        }
      }}
      inert={!active || suspended}
      aria-hidden={!active || suspended}
      style={{ zIndex: active ? 2 : 0 }}
      className="absolute inset-0 min-w-0 overflow-hidden bg-background"
    >
      <Activity mode={suspended || (!active && exited) ? 'hidden' : 'visible'}>
        <ScrollArea
          className="h-full"
          topOffset={32}
          navigationScrollKey={retainedScrollKey}
          navigationActive={active}
        >
          <div className="relative">
            <DetailScrollHeader className="-mb-8" />
            <div className="pt-6 min-h-full transition-colors duration-300">{children}</div>
          </div>
        </ScrollArea>
      </Activity>
    </motion.div>
  );
}
