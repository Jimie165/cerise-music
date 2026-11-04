import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import {
  animate,
  motion,
  useMotionValue,
  useTransform,
  useVelocity,
  type MotionValue,
} from 'framer-motion';
import { IoCheckmark, IoChevronDown } from 'react-icons/io5';
import clsx from 'clsx';
import { MenuGlass } from '@/components/common/MenuSurface';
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

/** 左侧标签、右侧控件的标准设置行。 */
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
      className={clsx('flex min-h-11 items-center justify-between gap-4 px-3.5 py-2.5', className)}
    >
      <div className="min-w-0 flex-1">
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
const SWITCH_SCALE_X_SPRING = { type: 'spring', stiffness: 250, damping: 19 } as const;
const SWITCH_SCALE_Y_SPRING = { type: 'spring', stiffness: 250, damping: 22 } as const;
// iOS 26 proportions scaled for desktop: 46×20 track, 26×16 thumb, 2px inset.
const SWITCH_TRAVEL = 16;
const SWITCH_PRESSED_SCALE = 1.5;

const clampUnit = (value: number): number => Math.min(1, Math.max(0, value));
const squash = (velocity: number, amount: number): number =>
  Math.min(0.2, (Math.abs(velocity) / 50) * amount);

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
  const velocity = useVelocity(fraction);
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
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);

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
        drag.current = { x: event.clientX, start: fraction.get(), moved: false };
        setPressed(true);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const dx = event.clientX - current.x;
        if (Math.abs(dx) > 2) current.moved = true;
        if (current.moved) fraction.set(clampUnit(current.start + dx / SWITCH_TRAVEL));
      }}
      onPointerUp={() => {
        const current = drag.current;
        if (!current) return;
        drag.current = null;
        setPressed(false);
        settle(current.moved ? fraction.get() >= 0.5 : !checked);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setPressed(false);
        settle(checked);
      }}
      // Pointer input is handled above; this only serves keyboard activation.
      onClick={(event) => event.detail === 0 && onChange(!checked)}
      className="relative h-5 w-[46px] shrink-0 touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
    >
      <motion.span
        className="absolute inset-0"
        style={glassMounted ? { maskImage: trackMask, WebkitMaskImage: trackMask } : undefined}
      >
        <SwitchTrack fraction={fraction} />
      </motion.span>
      <motion.span
        className="liquid-switch-thumb absolute top-0.5 left-0 isolate h-4 w-[26px] rounded-full shadow-[0_0_4px_rgb(0_0_0/0.05)]"
        style={{ x, scaleX: thumbScaleX, scaleY: thumbScaleY }}
      >
        {glassMounted && (
          <>
            <LiquidGlassSurface refraction={7} maxBezel={4} chroma={0.15} />
            <motion.span
              aria-hidden="true"
              className="absolute -top-0.5 h-5 w-[46px]"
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

/** macOS 弹出式按钮（Pop-up Button）。 */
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

  return (
    <Listbox value={value} onChange={onChange}>
      <ListboxButton
        aria-label={label}
        className="settings-control flex max-w-64 items-center gap-1.5 rounded-md py-1 pl-2.5 pr-1.5 text-[13px] text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
      >
        <span className="truncate">{selectedLabel}</span>
        <IoChevronDown className="shrink-0 text-base text-on-surface-variant" />
      </ListboxButton>
      <ListboxOptions
        anchor="bottom end"
        transition
        className={clsx(
          'glass-panel isolate min-w-(--button-width) rounded-xl p-1 [--anchor-gap:6px] focus:outline-none data-closed:-translate-y-1',
          menuClassName,
        )}
      >
        <MenuGlass />
        <div className="max-h-70 overflow-y-auto">
          {options.map((option) => (
            <ListboxOption
              key={option.value}
              value={option.value}
              className="group flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-[13px] text-on-surface data-selected:bg-secondary-container/50 data-focus:bg-secondary-container data-focus:text-on-secondary-container"
            >
              <IoCheckmark
                className={clsx(
                  'mt-0.5 shrink-0 text-sm',
                  option.value === value ? 'opacity-100' : 'opacity-0',
                )}
              />
              <span className="min-w-0">
                <span className="block">{option.label}</span>
                {option.description && (
                  <span className="block text-[11px] text-on-surface-variant group-data-focus:text-on-secondary-container/80">
                    {option.description}
                  </span>
                )}
              </span>
            </ListboxOption>
          ))}
        </div>
      </ListboxOptions>
    </Listbox>
  );
}
