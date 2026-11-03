import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import {
  createGlass,
  type CreateGlassOptions,
  type LiquidGlassController,
} from '@/utils/liquidGlass';

export interface LiquidGlassSurfaceProps extends CreateGlassOptions {
  className?: string;
  visible?: boolean;
}

export default function LiquidGlassSurface({
  className,
  visible = true,
  radius = Infinity,
  refraction = 24,
  bezel = 0.92,
  curvature = 2.6,
  ior = 1.5,
  invert = false,
  chroma = 0.2,
  blur = 0.8,
  specular = 0.9,
  specularWidth = 2.4,
  lightAngle = -115,
  mapScale = 0,
}: LiquidGlassSurfaceProps) {
  const glassRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<LiquidGlassController | null>(null);

  useEffect(() => {
    const el = glassRef.current;
    if (!el) return;

    const controller = createGlass(el, {
      mode: 'backdrop',
      fit: true,
      clip: true,
      radius,
      refraction,
      bezel,
      curvature,
      ior,
      invert,
      chroma,
      blur,
      specular,
      specularWidth,
      lightAngle,
      mapScale,
    });
    controllerRef.current = controller;

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
    // Initialize once on mount; parameter updates are handled by the secondary effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    controllerRef.current?.update({
      radius,
      refraction,
      bezel,
      curvature,
      ior,
      invert,
      chroma,
      blur,
      specular,
      specularWidth,
      lightAngle,
      mapScale,
    });
  }, [
    radius,
    refraction,
    bezel,
    curvature,
    ior,
    invert,
    chroma,
    blur,
    specular,
    specularWidth,
    lightAngle,
    mapScale,
  ]);

  return (
    <div
      aria-hidden="true"
      className={clsx(
        'liquid-glass-surface pointer-events-none absolute inset-0 -z-10 rounded-[inherit]',
        className,
      )}
    >
      <div
        ref={glassRef}
        className={clsx(
          'liquid-glass-refract absolute inset-0 rounded-[inherit] transition-opacity duration-180',
          visible ? 'opacity-100' : 'opacity-0',
        )}
      />
      <div
        className={clsx(
          'liquid-glass-chrome absolute inset-0 rounded-[inherit] transition-opacity duration-180',
          visible ? 'opacity-100' : 'opacity-0',
        )}
      />
    </div>
  );
}
