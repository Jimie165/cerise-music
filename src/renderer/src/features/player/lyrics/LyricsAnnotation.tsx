import { useState, type ReactElement } from 'react';
import { motion } from 'framer-motion';
import { useThemeStore } from '@/store/useThemeStore';

/** Keep clipping and opacity animation out of the steady playback render tree. */
export default function LyricsAnnotation({
  visible,
  children,
  onBeforeHide,
}: {
  visible: boolean;
  children: ReactElement;
  onBeforeHide?: (() => void) | undefined;
}) {
  const reducedMotion = useThemeStore((state) => state.reducedMotion);
  const [state, setState] = useState({ target: visible, animating: false });
  const changing = state.target !== visible;
  // Reduced motion unmounts the transition before it completes, so it must not stay pending.
  const animating = !reducedMotion && (changing || state.animating);
  if (changing || animating !== state.animating) setState({ target: visible, animating });

  if (!animating) return visible ? children : null;

  return (
    <motion.span
      className="lyrics-annotation-transition block overflow-hidden"
      aria-hidden={!visible}
      initial={{ height: visible ? 0 : 'auto', opacity: visible ? 0 : 1 }}
      animate={{ height: visible ? 'auto' : 0, opacity: visible ? 1 : 0 }}
      transition={{
        height: { duration: 0.2, delay: visible ? 0 : 0.18, ease: 'easeOut' },
        opacity: { duration: 0.2, delay: visible ? 0.1 : 0, ease: 'easeOut' },
      }}
      onAnimationComplete={() => {
        if (!visible) onBeforeHide?.();
        setState({ target: visible, animating: false });
      }}
    >
      {children}
    </motion.span>
  );
}
