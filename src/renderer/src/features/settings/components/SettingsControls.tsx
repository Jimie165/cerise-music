import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import {
  animate,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  useVelocity,
  type MotionValue,
} from 'framer-motion';
import { LuChevronsUpDown } from 'react-icons/lu';
import clsx from 'clsx';
import { MenuCheckmark, MenuGlass } from '@/components/common/MenuSurface';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';

/** macOS 分组表单：标题 + 圆角分组 + 可选脚注。 */
export function SettingsGroup({
  title,
  footer,
  children,
}: {
  title?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1.5">
      {title && <h3 className="px-3.5 text-[13px] font-semibold text-on-surface">{title}</h3>}
      <div className="settings-group overflow-hidden rounded-xl">{children}</div>
      {footer && (
        <p className="px-3.5 pt-0.5 text-xs leading-relaxed text-on-surface-variant">{footer}</p>
      )}
    </section>
  );
}

/** 左侧标签、右侧控件的标准设置行；标签放不下时控件换到下一行。 */
export function SettingsRow({
  label,
  description,
  children,
  className,
}: {
  label: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        'flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3.5 py-2.5',
        className,
      )}
    >
      <div className="min-w-30 flex-1">
        <div className="text-sm text-on-surface">{label}</div>
        {description && (
          <div className="mt-0.5 text-xs leading-snug text-on-surface-variant">{description}</div>
        )}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

// After Kyant's LiquidToggle. Compose spring(ratio, stiffness) is framer's damping = 2·ratio·√stiffness.
const SWITCH_SPRING = { type: 'spring', stiffness: 1000, damping: 63 } as const;
// Kyant's velocity spring (ratio 0.5, stiffness 300).
const VELOCITY_SPRING = { stiffness: 300, damping: 17 } as const;
const SWITCH_SCALE_X_SPRING = { type: 'spring', stiffness: 250, damping: 19 } as const;
const SWITCH_SCALE_Y_SPRING = { type: 'spring', stiffness: 250, damping: 22 } as const;
// iOS 26 proportions scaled for desktop: 46×20 track, 26×16 thumb, 2px inset.
const SWITCH_TRAVEL = 16;
const SWITCH_PRESSED_SCALE = 1.5;

/**
 * Drag speed for the thumb's squash. Pointer moves land irregularly, so raw velocity flickers
 * between a spike and zero on a slow drag; following it through Kyant's spring keeps it steady.
 */
function useThumbVelocity(fraction: MotionValue<number>): MotionValue<number> {
  return useSpring(useVelocity(fraction), VELOCITY_SPRING);
}

const clampUnit = (value: number): number => Math.min(1, Math.max(0, value));
// Kyant's squash from speed in fractions of the range per second: the toggle divides it by 50,
// the slider by 10, so only a fast swipe reaches the 0.2 limit.
const squash = (velocity: number, amount: number, perUnit = 1 / 50): number =>
  Math.min(0.2, Math.abs(velocity) * perUnit * amount);

function SwitchTrack({ fraction }: { fraction: MotionValue<number> }) {
  return (
    <>
      <span className="absolute inset-0 rounded-full bg-[#787878]/20 dark:bg-[#787880]/36" />
      <motion.span
        className="absolute inset-0 rounded-full bg-[#34c759] dark:bg-[#30d158]"
        style={{ opacity: fraction }}
      />
    </>
  );
}

export function SettingsSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  const fraction = useMotionValue(checked ? 1 : 0);
  const press = useMotionValue(0);
  const scaleX = useMotionValue(1);
  const scaleY = useMotionValue(1);
  const velocity = useThumbVelocity(fraction);
  const x = useTransform(fraction, (value) => 2 + SWITCH_TRAVEL * value);
  // The thumb stretches along the drag and flattens with its speed.
  const thumbScaleX = useTransform(
    [scaleX, velocity],
    ([scale, speed]: number[]) => scale / (1 - squash(speed, 0.75)),
  );
  const thumbScaleY = useTransform(
    [scaleY, velocity],
    ([scale, speed]: number[]) => scale * (1 - squash(speed, 0.25)),
  );
  const surfaceOpacity = useTransform(press, (value) => 1 - value);
  // As in Kyant's toggle, the pressed lens covers the real track and shows it shrunk about the
  // thumb's centre (x 2/3 → 3/4, y 0 → 3/4), so the track looks narrower and the thumb larger.
  // The real track is cut away under the thumb so the glass sees the page behind instead.
  const trackMask = useTransform([x, press, thumbScaleX], ([left, value, scale]: number[]) => {
    const centre = left + 13;
    // The cut fades over the thumb's rounded ends, where the lens bends it, so no edge shows.
    const outer = 13 * scale;
    const inner = Math.max(0, outer - 8);
    const hole = `rgb(0 0 0 / ${1 - value})`;
    return `linear-gradient(to right, #000 ${centre - outer}px, ${hole} ${centre - inner}px, ${hole} ${centre + inner}px, #000 ${centre + outer}px)`;
  });
  const lensTrackLeft = useTransform(x, (value) => -value);
  const lensTrackOrigin = useTransform(x, (value) => `${value + 13}px 10px`);
  // Drawn inside the scaled thumb, so the thumb's own scale is divided out.
  const lensTrackScaleX = useTransform(
    [press, thumbScaleX],
    ([value, scale]: number[]) => (2 / 3 + value / 12) / scale,
  );
  const lensTrackScaleY = useTransform(
    [press, thumbScaleY],
    ([value, scale]: number[]) => (0.75 * value) / scale,
  );
  // The glass lens exists only while pressed; at rest the thumb is an opaque white capsule.
  const [glassMounted, setGlassMounted] = useState(false);
  const drag = useRef<{ x: number; start: number; target: number; moved: boolean } | null>(null);

  useEffect(() => {
    if (!drag.current) void animate(fraction, checked ? 1 : 0, SWITCH_SPRING);
  }, [checked, fraction]);

  const setPressed = (pressed: boolean): void => {
    if (pressed) setGlassMounted(true);
    const release = animate(press, pressed ? 1 : 0, SWITCH_SPRING);
    void animate(scaleX, pressed ? SWITCH_PRESSED_SCALE : 1, SWITCH_SCALE_X_SPRING);
    void animate(scaleY, pressed ? SWITCH_PRESSED_SCALE : 1, SWITCH_SCALE_Y_SPRING);
    if (!pressed) void release.then(() => press.get() === 0 && setGlassMounted(false));
  };

  const settle = (next: boolean): void => {
    void animate(fraction, next ? 1 : 0, SWITCH_SPRING);
    if (next !== checked) onChange(next);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          x: event.clientX,
          start: fraction.get(),
          target: fraction.get(),
          moved: false,
        };
        setPressed(true);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const dx = event.clientX - current.x;
        if (Math.abs(dx) > 2) current.moved = true;
        // Like Kyant's updateValue, the thumb follows the drag through the value spring.
        if (current.moved) {
          current.target = clampUnit(current.start + dx / SWITCH_TRAVEL);
          void animate(fraction, current.target, SWITCH_SPRING);
        }
      }}
      onPointerUp={() => {
        const current = drag.current;
        if (!current) return;
        drag.current = null;
        setPressed(false);
        settle(current.moved ? current.target >= 0.5 : !checked);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setPressed(false);
        settle(checked);
      }}
      // Pointer input is handled above; this only serves keyboard activation.
      onClick={(event) => event.detail === 0 && onChange(!checked)}
      className="relative h-5 w-11.5 shrink-0 touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
    >
      <motion.span
        className="absolute inset-0"
        style={glassMounted ? { maskImage: trackMask, WebkitMaskImage: trackMask } : undefined}
      >
        <SwitchTrack fraction={fraction} />
      </motion.span>
      <motion.span
        className="liquid-switch-thumb absolute top-0.5 left-0 isolate h-4 w-6.5 rounded-full shadow-[0_0_4px_rgb(0_0_0/0.05)]"
        style={{ x, scaleX: thumbScaleX, scaleY: thumbScaleY }}
      >
        {glassMounted && (
          <>
            <LiquidGlassSurface refraction={7} maxBezel={4} chroma={0.15} />
            <motion.span
              aria-hidden="true"
              className="absolute -top-0.5 h-5 w-11.5"
              style={{
                left: lensTrackLeft,
                transformOrigin: lensTrackOrigin,
                scaleX: lensTrackScaleX,
                scaleY: lensTrackScaleY,
              }}
            >
              <SwitchTrack fraction={fraction} />
            </motion.span>
          </>
        )}
        <motion.span
          className="absolute inset-0 rounded-full bg-white"
          style={{ opacity: surfaceOpacity }}
        />
      </motion.span>
    </button>
  );
}

// After Kyant's LiquidSlider: a 4px track with a blue fill and the switch's 26×16 thumb.
const SLIDER_DIMENSIONS = { width: 128, trackHeight: 4, thumbWidth: 26, thumbHeight: 16 };

const SLIDER_TRACK_CLASS = 'bg-[#787878]/20 dark:bg-[#787880]/36';
const SLIDER_FILL_CLASS = 'bg-[#0088ff] dark:bg-[#0091ff]';

function SliderTrack({
  width,
  trackClassName,
  fillClassName,
}: {
  width: MotionValue<number>;
  trackClassName: string;
  fillClassName: string;
}) {
  return (
    <>
      <span className={clsx('absolute inset-0 rounded-full', trackClassName)} />
      <motion.span
        className={clsx('absolute inset-y-0 left-0 rounded-full', fillClassName)}
        style={{ width }}
      />
    </>
  );
}

export function SettingsSlider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  trackClassName = SLIDER_TRACK_CLASS,
  fillClassName = SLIDER_FILL_CLASS,
  dimensions = SLIDER_DIMENSIONS,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  trackClassName?: string;
  fillClassName?: string;
  dimensions?: typeof SLIDER_DIMENSIONS;
}) {
  const { width: sliderWidth, trackHeight, thumbWidth, thumbHeight } = dimensions;
  const trackTop = (thumbHeight - trackHeight) / 2;
  const toFraction = (next: number): number => (next - min) / (max - min);
  const snap = (raw: number): number =>
    Math.min(max, Math.max(min, min + Math.round((raw - min) / step) * step));
  const fraction = useMotionValue(toFraction(value));
  const press = useMotionValue(0);
  const scaleX = useMotionValue(1);
  const scaleY = useMotionValue(1);
  const velocity = useThumbVelocity(fraction);
  const fillWidth = useTransform(fraction, (part) => part * sliderWidth);
  // Kyant keeps the thumb's centre on the value but lets it overhang each end by a quarter.
  const left = useTransform(fraction, (part) =>
    Math.min(
      sliderWidth - (thumbWidth * 3) / 4,
      Math.max(-thumbWidth / 4, part * sliderWidth - thumbWidth / 2),
    ),
  );
  const thumbScaleX = useTransform(
    [scaleX, velocity],
    ([scale, speed]: number[]) => scale / (1 - squash(speed, 0.75, 1 / 10)),
  );
  const thumbScaleY = useTransform(
    [scaleY, velocity],
    ([scale, speed]: number[]) => scale * (1 - squash(speed, 0.25, 1 / 10)),
  );
  const surfaceOpacity = useTransform(press, (part) => 1 - part);
  // The thumb is laid out at its pressed size and scaled down at rest, so its glass is computed
  // at full resolution when pressed instead of being stretched (which jags the lens edges).
  const layoutX = useTransform(left, (thumbLeft) => thumbLeft - thumbWidth / 4);
  const layoutScaleX = useTransform(thumbScaleX, (scale) => scale / SWITCH_PRESSED_SCALE);
  const layoutScaleY = useTransform(thumbScaleY, (scale) => scale / SWITCH_PRESSED_SCALE);
  // As with the switch, the pressed lens hides the real track beneath it and shows the track
  // scaled about its centre (x 2/3 → 1, y 0 → 1), fading the cut over the thumb's rounded ends.
  const half = thumbWidth / 2;
  const trackMask = useTransform(
    [left, press, thumbScaleX],
    ([thumbLeft, part, scale]: number[]) => {
      const centre = thumbLeft + half;
      const outer = half * scale;
      const inner = Math.max(0, outer - 8);
      const hole = `rgb(0 0 0 / ${1 - part})`;
      return `linear-gradient(to right, #000 ${centre - outer}px, ${hole} ${centre - inner}px, ${hole} ${centre + inner}px, #000 ${centre + outer}px)`;
    },
  );
  // The scaled track sits behind the thumb, clipped to its pressed outline, so the glass refracts
  // it like Kyant's lens bends its track backdrop.
  const lensTrackClip = useTransform(
    [left, thumbScaleX, thumbScaleY],
    ([thumbLeft, scaleX, scaleY]: number[]) => {
      const centre = thumbLeft + half;
      const rx = half * scaleX;
      const ry = (thumbHeight / 2) * scaleY;
      // The clip box extends the thumb's height above and below the slider.
      const top = thumbHeight + thumbHeight / 2 - ry;
      return `inset(${top}px ${sliderWidth - centre - rx}px ${top}px ${centre - rx}px round ${ry}px)`;
    },
  );
  const lensTrackOrigin = useTransform(
    left,
    (thumbLeft) => `${thumbLeft + half}px ${thumbHeight / 2 - trackTop}px`,
  );
  const lensTrackScaleX = useTransform(press, (part) => 2 / 3 + part / 3);
  const [glassMounted, setGlassMounted] = useState(false);
  const drag = useRef<{ x: number; start: number; width: number } | null>(null);
  const emitted = useRef(value);

  useEffect(() => {
    if (drag.current) return;
    emitted.current = value;
    void animate(fraction, (value - min) / (max - min), SWITCH_SPRING);
  }, [value, min, max, fraction]);

  const setPressed = (pressed: boolean): void => {
    if (pressed) setGlassMounted(true);
    const release = animate(press, pressed ? 1 : 0, SWITCH_SPRING);
    void animate(scaleX, pressed ? SWITCH_PRESSED_SCALE : 1, SWITCH_SCALE_X_SPRING);
    void animate(scaleY, pressed ? SWITCH_PRESSED_SCALE : 1, SWITCH_SCALE_Y_SPRING);
    if (!pressed) void release.then(() => press.get() === 0 && setGlassMounted(false));
  };

  // Pointer movement follows snapped values directly; external updates can still spring into place.
  const moveTo = (part: number): void => {
    const next = snap(min + part * (max - min));
    if (next === emitted.current) return;
    emitted.current = next;
    fraction.set(toFraction(next));
    onChange(next);
  };

  const release = (): void => {
    drag.current = null;
    setPressed(false);
    void animate(fraction, toFraction(emitted.current), SWITCH_SPRING);
  };

  return (
    <div
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        fraction.stop();
        // A press on the track jumps there first; dragging then moves relative to it.
        const bounds = event.currentTarget.getBoundingClientRect();
        const offset = ((event.clientX - bounds.left) / bounds.width) * sliderWidth;
        const thumbLeft = left.get();
        const onThumb = offset >= thumbLeft && offset <= thumbLeft + thumbWidth;
        const start = onThumb ? fraction.get() : clampUnit(offset / sliderWidth);
        if (!onThumb) {
          moveTo(start);
        }
        drag.current = { x: event.clientX, start, width: bounds.width };
        setPressed(true);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const part = clampUnit(current.start + (event.clientX - current.x) / current.width);
        moveTo(part);
      }}
      onPointerUp={() => drag.current && release()}
      onPointerCancel={() => drag.current && release()}
      onLostPointerCapture={() => drag.current && release()}
      className="relative shrink-0 touch-none rounded-full has-focus-visible:ring-2 has-focus-visible:ring-primary/60"
      style={{ width: sliderWidth, height: thumbHeight }}
    >
      {/* The native range keeps focus, keys and accessibility; the liquid track is drawn over it. */}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
        className="sr-only"
      />
      <motion.span
        className="absolute inset-x-0"
        style={{
          top: trackTop,
          height: trackHeight,
          ...(glassMounted && { maskImage: trackMask, WebkitMaskImage: trackMask }),
        }}
      >
        <SliderTrack
          width={fillWidth}
          trackClassName={trackClassName}
          fillClassName={fillClassName}
        />
      </motion.span>
      {glassMounted && (
        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0"
          style={{ top: -thumbHeight, bottom: -thumbHeight, clipPath: lensTrackClip }}
        >
          <motion.span
            className="absolute inset-x-0"
            style={{
              top: thumbHeight + trackTop,
              height: trackHeight,
              transformOrigin: lensTrackOrigin,
              scaleX: lensTrackScaleX,
              scaleY: press,
            }}
          >
            <SliderTrack
              width={fillWidth}
              trackClassName={trackClassName}
              fillClassName={fillClassName}
            />
          </motion.span>
        </motion.span>
      )}
      <motion.span
        className="liquid-switch-thumb absolute left-0 isolate rounded-full shadow-[0_0.75px_6px_rgb(0_0_0/0.18),0_0_0_0.75px_rgb(0_0_0/0.06)]"
        style={{
          top: (thumbHeight * (1 - SWITCH_PRESSED_SCALE)) / 2,
          width: thumbWidth * SWITCH_PRESSED_SCALE,
          height: thumbHeight * SWITCH_PRESSED_SCALE,
          x: layoutX,
          scaleX: layoutScaleX,
          scaleY: layoutScaleY,
        }}
      >
        {/* Kyant's lens (10dp rim, 14dp bend on a 24dp thumb) at this thumb's pressed height. */}
        {glassMounted && (
          <LiquidGlassSurface
            refraction={(thumbHeight * 14) / 16}
            maxBezel={(thumbHeight * 10) / 16}
            chroma={0.15}
            mapScale={3}
          />
        )}
        <motion.span
          className="absolute inset-0 rounded-full bg-white"
          style={{ opacity: surfaceOpacity }}
        />
      </motion.span>
    </div>
  );
}

export function SettingsSegmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
}) {
  const indicatorId = useId();

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="settings-subtle inline-flex rounded-lg p-0.5"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={clsx(
              'relative min-w-16 rounded-md px-3 py-1 text-[13px] font-medium transition-colors',
              selected ? 'text-on-surface' : 'text-on-surface-variant hover:text-on-surface',
            )}
          >
            {selected && (
              <motion.span
                layoutId={indicatorId}
                className="settings-control settings-segment-indicator absolute inset-0 rounded-md"
                transition={{ type: 'spring', duration: 0.3, bounce: 0.15 }}
              />
            )}
            <span className="relative">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function SettingsPopup<T extends string>({
  label,
  value,
  onChange,
  options,
  buttonLabel,
  menuClassName = 'z-50',
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; description?: string }[];
  buttonLabel?: string;
  menuClassName?: string;
}) {
  const selectedLabel = buttonLabel ?? options.find((option) => option.value === value)?.label;
  // Longer lists scroll inside the glass panel so its surface stays fixed.
  const alignSelection = options.length <= 7;
  const items = options.map((option) => (
    <ListboxOption
      key={option.value}
      value={option.value}
      className="group relative flex cursor-default items-start gap-1 rounded-md px-1 py-1 text-[13px]/4 data-focus:bg-secondary-container data-focus:text-on-secondary-container"
    >
      <MenuCheckmark
        checked={option.value === value}
        className="mt-px text-primary group-data-focus:text-on-secondary-container"
      />
      <span className="min-w-0 wrap-break-word pr-1">
        <span className="block">{option.label}</span>
        {option.description && (
          <span className="block text-[11px] text-on-surface-variant group-data-focus:text-on-secondary-container/80">
            {option.description}
          </span>
        )}
      </span>
    </ListboxOption>
  ));

  return (
    <Listbox value={value} onChange={onChange}>
      <ListboxButton
        aria-label={label}
        className="settings-control inline-flex min-w-16 max-w-64 items-center justify-between gap-2 rounded-md px-2 py-0.5 text-[13px]/5 text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
      >
        <span className="truncate">{selectedLabel}</span>
        <LuChevronsUpDown
          aria-hidden="true"
          className="size-3.5 shrink-0 text-on-surface-variant"
        />
      </ListboxButton>
      <ListboxOptions
        anchor={
          alignSelection
            ? { to: 'selection start', offset: '-0.75rem', padding: '0.5rem' }
            : { to: 'bottom end', gap: '0.25rem', padding: '0.5rem' }
        }
        transition
        className={clsx(
          'glass-panel select-panel isolate w-max min-w-[calc(var(--button-width)+0.75rem)] max-w-[min(22rem,calc(100vw-1rem))] rounded-xl p-1 text-on-surface [--anchor-max-height:17.5rem] focus:outline-none',
          !alignSelection && 'grid',
          menuClassName,
        )}
      >
        <MenuGlass />
        {alignSelection ? (
          items
        ) : (
          <div
            ref={(list) => {
              const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]');
              if (list && selected) {
                list.scrollTop =
                  selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
              }
            }}
            className="relative max-h-70 min-h-0 overflow-y-auto"
          >
            {items}
          </div>
        )}
      </ListboxOptions>
    </Listbox>
  );
}
