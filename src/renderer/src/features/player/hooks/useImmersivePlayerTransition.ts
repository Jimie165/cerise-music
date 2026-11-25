import { useCallback, useEffect, useRef, useState } from 'react';

const waitForPaint = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });

type Phase = 'closed' | 'opening' | 'open' | 'preparing-close' | 'closing';

/** 管理沉浸播放器与底层页面的冻结、预热和开关时序。 */
export function useImmersivePlayerTransition() {
  const [phase, setPhase] = useState<Phase>('closed');
  const phaseRef = useRef<Phase>('closed');
  const transitionSequenceRef = useRef(0);
  const changePhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const open = useCallback(() => {
    const current = phaseRef.current;
    if (current === 'open' || current === 'opening') return;
    transitionSequenceRef.current += 1;
    changePhase(current === 'preparing-close' ? 'open' : 'opening');
  }, [changePhase]);

  const close = useCallback(async () => {
    if (phaseRef.current === 'opening') {
      changePhase('closing');
      return;
    }
    if (phaseRef.current !== 'open') return;

    const sequence = ++transitionSequenceRef.current;
    changePhase('preparing-close');

    // Lay out the resumed page while the player still fully covers it.
    await waitForPaint();
    await waitForPaint();
    if (transitionSequenceRef.current !== sequence) return;

    changePhase('closing');
  }, [changePhase]);

  const toggle = useCallback(() => {
    if (phaseRef.current === 'open' || phaseRef.current === 'opening') {
      void close();
      return;
    }
    open();
  }, [close, open]);

  const handleOpened = useCallback(() => {
    if (phaseRef.current === 'opening') changePhase('open');
  }, [changePhase]);

  const handleClosed = useCallback(() => {
    if (phaseRef.current === 'closing') changePhase('closed');
  }, [changePhase]);

  useEffect(() => {
    const handleOpen = () => open();
    const handleClose = () => void close();

    window.addEventListener('open-fullscreen-player', handleOpen);
    window.addEventListener('close-fullscreen-player', handleClose);
    return () => {
      window.removeEventListener('open-fullscreen-player', handleOpen);
      window.removeEventListener('close-fullscreen-player', handleClose);
    };
  }, [close, open]);

  return {
    isOpen: phase === 'opening' || phase === 'open' || phase === 'preparing-close',
    isBaseLayerFrozen: phase === 'open',
    isCovering: phase !== 'closed',
    open,
    close,
    toggle,
    handleOpened,
    handleClosed,
  };
}
