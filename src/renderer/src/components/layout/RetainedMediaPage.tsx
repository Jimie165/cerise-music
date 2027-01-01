import { Activity, useState, useEffect, useLayoutEffect } from 'react';
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import ScrollArea from '@/components/common/ScrollArea';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { useCoveredPage } from '@/hooks/useCoveredPage';
import { afterMountSettles, coveredPageExit, getPageMotion } from '@/utils/viewTransition';

// `inert` already blocks input. The inherited pointer-events of pageMotion would restyle every
// element of the retained page a second time.
const { pointerEvents: _leaveCovered, ...leaveCovered } = coveredPageExit;
function getVariants({ initial, animate, exit }: ReturnType<typeof getPageMotion>) {
  const { pointerEvents: _enter, ...enter } = animate;
  const { pointerEvents: _leave, ...leave } = exit;
  return { wait: { ...initial, transition: { duration: 0 } }, enter, leave, leaveCovered };
}

export default function RetainedMediaPage({
  active,
  upcoming = false,
  suspended = false,
  children,
  scrollKey,
  onExitComplete,
}: {
  active: boolean;
  /** Next to be shown, once the previous page has left. */
  upcoming?: boolean;
  suspended?: boolean;
  children: ReactNode;
  scrollKey: number | undefined;
  onExitComplete?: () => void;
}) {
  const [retainedScrollKey, setRetainedScrollKey] = useState(scrollKey);
  if (scrollKey !== undefined && scrollKey !== retainedScrollKey) setRetainedScrollKey(scrollKey);
  const covered = useCoveredPage(active);
  const [visited, setVisited] = useState(active);
  const [exited, setExited] = useState(!active);
  if (active && !visited) setVisited(true);
  if (active && exited) setExited(false);
  // Resuming a page can take longer than its entry animation. It starts behind the previous
  // page's exit, which is composited by then, and the entry waits until it is done.
  const [resumed, setResumed] = useState(false);
  if (resumed && !upcoming) setResumed(false);
  useEffect(() => (upcoming ? afterMountSettles(() => setResumed(true)) : undefined), [upcoming]);
  const [settled, setSettled] = useState(active);
  if (settled && !active) setSettled(false);
  useLayoutEffect(
    () => (active && !settled ? afterMountSettles(() => setSettled(true)) : undefined),
    [active, settled],
  );
  useEffect(() => {
    window.dispatchEvent(new Event('cerise:history-roots'));
    return () => {
      window.dispatchEvent(new Event('cerise:history-roots'));
    };
  }, [visited]);
  if (!visited) return null;

  const pageMotion = getPageMotion();
  return (
    <motion.div
      data-history-root
      data-retained-media-page
      initial={pageMotion.initial}
      variants={getVariants(pageMotion)}
      animate={active ? (settled ? 'enter' : 'wait') : covered ? 'leaveCovered' : 'leave'}
      transition={pageMotion.transition}
      onAnimationComplete={(definition) => {
        if ((definition === 'leave' || definition === 'leaveCovered') && !active) {
          setExited(true);
          onExitComplete?.();
        }
      }}
      inert={!active || suspended}
      aria-hidden={!active || suspended}
      style={{ zIndex: active ? 2 : 0 }}
      className="absolute inset-0 min-w-0 overflow-hidden bg-background"
    >
      <Activity
        mode={suspended || (!active && !resumed && (exited || covered)) ? 'hidden' : 'visible'}
      >
        <ScrollArea
          className="h-full"
          topOffset={48}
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
