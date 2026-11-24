import { useState, type ReactElement } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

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
  const reducedMotion = useReducedMotion();
  const [state, setState] = useState({ target: visible, animating: false });
  const changing = state.target !== visible;
  if (changing) setState({ target: visible, animating: true });

  if (reducedMotion || (!changing && !state.animating)) return visible ? children : null;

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
