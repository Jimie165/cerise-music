import { useContext, useEffect, useLayoutEffect, useRef } from 'react';
import clsx from 'clsx';
import {
  createGlass,
  glassTone,
  glassToneFilter,
  type CreateGlassOptions,
  type GlassAppearance,
  type GlassTone,
  type LiquidGlassController,
} from '@/utils/liquidGlass';
import { GlassBackdropContext, type GlassBackdrop } from '@/hooks/useBackdropLuminance';

function toneFor(
  backdrop: GlassBackdrop | null,
  appearance: GlassAppearance | undefined,
  blur: number,
): GlassTone | null {
  const tone = backdrop
    ? glassTone(backdrop.luminance, backdrop.appearance)
    : appearance && glassTone(appearance === 'light' ? 1 : 0, appearance);
  return tone ? { ...tone, blur: Math.max(tone.blur, blur) } : null;
}

export interface LiquidGlassSurfaceProps extends CreateGlassOptions {
  className?: string;
  visible?: boolean;
  /** Fixed tone for glass outside a sampled backdrop, such as menus following the app theme. */
  appearance?: GlassAppearance;
  /**
   * Refract through the SVG lens. Large panels pass false: their lens rim costs a full-size SVG
   * pass every scrolled frame, so they keep only the native CSS frost with the same tone.
   */
  lens?: boolean;
}

export default function LiquidGlassSurface({
  className,
  visible = true,
  appearance,
  lens = true,
  radius = Infinity,
  refraction = 24,
  bezel = 0.92,
  maxBezel = Infinity,
  curvature = 2.6,
  ior = 1.5,
  invert = false,
  chroma = 0,
  // Minimum frost; an adaptive tone may frost more.
  blur = 0,
  specular = 0.5,
  specularWidth = 1,
  lightAngle = 45,
  mapScale = 0,
}: LiquidGlassSurfaceProps) {
  const glassRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<LiquidGlassController | null>(null);
  const backdrop = useContext(GlassBackdropContext);
  const tone = toneFor(backdrop, appearance, blur);
  const toned = tone !== null;

  // Created before paint with the current tone, so the glass is frosted on the first frame.
  useLayoutEffect(() => {
    const el = glassRef.current;
    if (!el || !lens) return;

    const controller = createGlass(el, {
      mode: 'backdrop',
      fit: true,
      clip: true,
      radius,
      refraction,
      bezel,
      maxBezel,
      curvature,
      ior,
      invert,
      chroma,
      blur,
      specular,
      specularWidth,
      lightAngle,
      mapScale,
      ...tone,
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
      maxBezel,
      curvature,
      ior,
      invert,
      chroma,
      // A tone owns the blur.
      ...(toned ? {} : { blur }),
      specular,
      specularWidth,
      lightAngle,
      mapScale,
    });
  }, [
    toned,
    radius,
    refraction,
    bezel,
    maxBezel,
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

  useLayoutEffect(() => {
    const target = toneFor(backdrop, appearance, blur);
    if (target) controllerRef.current?.update(target);
  }, [backdrop, appearance, blur]);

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
        style={!lens && tone ? { backdropFilter: glassToneFilter(tone) } : undefined}
      />
      <div
        data-rim={lens ? undefined : ''}
        className={clsx(
          'liquid-glass-chrome absolute inset-0 rounded-[inherit] transition-opacity duration-180',
          visible ? 'opacity-100' : 'opacity-0',
        )}
      />
    </div>
  );
}
