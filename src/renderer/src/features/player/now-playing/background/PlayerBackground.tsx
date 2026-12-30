import { AnimatePresence, motion } from 'framer-motion';
import { memo, useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import type { PulseFrame } from '@/features/player/now-playing/background/audioResponse';
import { FluidRenderer } from '@/features/player/now-playing/background/fluidRenderer';
import { IsolationRenderer } from '@/features/player/now-playing/background/isolationRenderer';
import { useThemeStore } from '@/store/useThemeStore';

type BackgroundRenderer = FluidRenderer | IsolationRenderer;

function BackgroundCanvas({
  src,
  active,
  releaseBuffer,
  variant,
  pulseRef,
}: {
  src: string;
  active: boolean;
  releaseBuffer: boolean;
  variant: 'fluid' | 'isolation';
  pulseRef?: RefObject<PulseFrame>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<BackgroundRenderer | null>(null);
  const isDark = useThemeStore((state) => state.isDark);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: BackgroundRenderer;
    try {
      renderer =
        variant === 'fluid' ? new FluidRenderer(canvas, pulseRef) : new IsolationRenderer(canvas);
    } catch (error) {
      console.error(`${variant === 'fluid' ? '网格' : 'Isolation'}背景初始化失败`, error);
      return;
    }
    rendererRef.current = renderer;
    const resizeObserver = new ResizeObserver(() => renderer.resize());
    resizeObserver.observe(canvas);
    const handleVisibility = () => renderer.setVisible(!document.hidden);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      resizeObserver.disconnect();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [pulseRef, variant]);

  useEffect(() => {
    if (rendererRef.current instanceof FluidRenderer) rendererRef.current.setDark(isDark);
  }, [isDark]);

  useEffect(() => {
    void rendererRef.current?.setArtwork(src);
  }, [src]);

  useEffect(() => {
    rendererRef.current?.setActive(active, releaseBuffer);
  }, [active, releaseBuffer]);

  return (
    <canvas ref={canvasRef} className="invisible absolute inset-0 h-full w-full" aria-hidden />
  );
}

export const PlayerBackground = memo(
  ({
    src,
    variant = 'fluid',
    active = true,
    releaseBuffer = false,
    pulseRef,
  }: {
    src: string | null;
    variant?: 'fluid' | 'isolation';
    active?: boolean;
    releaseBuffer?: boolean;
    pulseRef?: RefObject<PulseFrame>;
  }) => (
    <div className="pointer-events-none absolute inset-0 z-0 select-none overflow-hidden bg-[#777a7c]">
      <AnimatePresence mode="popLayout">
        {src && (
          <motion.div
            key={`${variant}-background`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.2, ease: 'easeInOut' }}
            className="absolute inset-0"
          >
            <BackgroundCanvas
              src={src}
              active={active}
              releaseBuffer={releaseBuffer}
              variant={variant}
              pulseRef={pulseRef}
            />
          </motion.div>
        )}
      </AnimatePresence>
      {/* 深色模式压暗背景，前景内容不受影响；流体背景在调色时自行压暗。 */}
      {variant === 'isolation' && (
        <div className="absolute inset-0 hidden bg-black/20 dark:block" />
      )}
    </div>
  ),
);
