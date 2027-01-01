import { useTranslation } from 'react-i18next';
import { useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { AnimatePresence, motion, type Variants } from 'framer-motion';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { IoChevronBack, IoChevronDown, IoChevronForward } from 'react-icons/io5';
import AnimatedMenuBody from '@/components/common/AnimatedMenuBody';
import { MenuGlass, dropdownPanelClassName } from '@/components/common/MenuSurface';
import {
  formatDate,
  monthWeeks,
  periodAt,
  periodLabel,
  type Period,
} from '@/features/settings/listeningPeriods';
import { useThemeStore } from '@/store/useThemeStore';

const CURRENT = {
  week: 'listeningStats.thisWeek',
  month: 'listeningStats.thisMonth',
  year: 'listeningStats.thisYear',
} as const;
type Move = 'previous' | 'next' | 'in' | 'out';
/** Pages slide in the direction of time; zooming between weeks and months scales them. */
const MOVES: Record<
  Move,
  { enter: { x?: string; scale?: number }; exit: { x?: string; scale?: number } }
> = {
  previous: { enter: { x: '-100%' }, exit: { x: '100%' } },
  next: { enter: { x: '100%' }, exit: { x: '-100%' } },
  in: { enter: { scale: 0.85 }, exit: { scale: 1.15 } },
  out: { enter: { scale: 1.15 }, exit: { scale: 0.85 } },
};
const pageVariants: Variants = {
  // Null means reduced motion: pages only fade.
  enter: (move: Move | null) => ({ opacity: 0, ...(move && MOVES[move].enter) }),
  shown: { opacity: 1, x: 0, scale: 1, pointerEvents: 'auto' },
  exit: (move: Move | null) => ({
    opacity: 0,
    pointerEvents: 'none',
    ...(move && MOVES[move].exit),
  }),
};
const focusClass = 'focus-visible:outline-2 focus-visible:outline-primary';

interface PeriodNavigatorProps {
  period: Period;
  now: number;
  /** Wall-clock time of the first record; nothing earlier can be opened. */
  first: number | null;
  onChange: (period: Period) => void;
}

/** Steps through periods, or opens a calendar from the label to jump to a distant one. */
export default function PeriodNavigator(props: PeriodNavigatorProps) {
  const { t } = useTranslation();
  const { period, now, first, onChange } = props;
  const label = periodLabel(period, now);
  const labelClass =
    'flex h-7 min-w-36 items-center justify-center gap-1 rounded-full px-3 text-[13px] font-medium text-on-surface tabular-nums';
  return (
    <div className="flex items-center gap-1">
      <StepButton
        label={t('listeningStats.previousPeriod')}
        disabled={first === null || period.from <= first}
        onClick={() => onChange(periodAt(period.kind, period.from - 1))}
      >
        <IoChevronBack aria-hidden="true" />
      </StepButton>
      {first !== null && first < periodAt(period.kind, now).from ? (
        <Popover>
          <PopoverButton
            aria-label={t('listeningStats.choosePeriod', { period: label })}
            className={clsx(
              labelClass,
              'transition-colors hover:bg-on-surface/8 data-open:bg-on-surface/8',
              focusClass,
            )}
          >
            {label}
            <IoChevronDown aria-hidden="true" className="text-xs text-on-surface-variant" />
          </PopoverButton>
          <PopoverPanel
            focus
            transition
            anchor={{ to: 'bottom', padding: '0.5rem' }}
            className={clsx(dropdownPanelClassName, 'w-68 origin-top! p-2.5!')}
          >
            {({ close }) => (
              <>
                <MenuGlass />
                <PeriodCalendar
                  {...props}
                  first={first}
                  onChange={(next) => {
                    onChange(next);
                    close();
                  }}
                />
              </>
            )}
          </PopoverPanel>
        </Popover>
      ) : (
        <span className={labelClass}>{label}</span>
      )}
      <StepButton
        label={t('listeningStats.nextPeriod')}
        disabled={period.to > now}
        onClick={() => onChange(periodAt(period.kind, period.to))}
      >
        <IoChevronForward aria-hidden="true" />
      </StepButton>
    </div>
  );
}

/** Weeks of a month, months of a year, or years, matching the period being chosen. */
function PeriodCalendar({
  period,
  now,
  first,
  onChange,
}: PeriodNavigatorProps & { first: number }) {
  const { t } = useTranslation();
  const { kind } = period;
  const shown = Math.min(period.to - 1, now);
  const [cursor, setCursor] = useState(shown);
  // Weeks can zoom out to months, so a distant one doesn't take a click per month.
  const [zoomedOut, setZoomedOut] = useState(false);
  const [move, setMove] = useState<Move>('next');
  const reducedMotion = useThemeStore((state) => state.reducedMotion);
  const motionMove = reducedMotion ? null : move;
  const turn = (direction: Move, to: number) => {
    setMove(direction);
    setCursor(to);
    if (direction === 'in' || direction === 'out') setZoomedOut(direction === 'out');
  };
  const cell = (option: Period) => ({
    type: 'button' as const,
    'aria-pressed': option.from <= shown && shown < option.to,
    disabled: option.to <= first || option.from > now,
    className: clsx(
      'min-h-8 rounded-lg text-[13px] text-on-surface tabular-nums transition-colors enabled:hover:bg-menu-hover disabled:opacity-30 aria-pressed:bg-primary! aria-pressed:text-on-primary',
      focusClass,
    ),
  });

  let content: ReactNode;
  if (kind === 'year') {
    const firstYear = new Date(first).getUTCFullYear();
    const count = new Date(now).getUTCFullYear() - firstYear + 1;
    content = (
      <div className="grid grid-cols-3 gap-1">
        {Array.from({ length: count }, (_, index) => {
          const year = periodAt('year', Date.UTC(firstYear + index, 0, 1));
          return (
            <button key={year.from} {...cell(year)} onClick={() => onChange(year)}>
              {periodLabel(year, now)}
            </button>
          );
        })}
      </div>
    );
  } else {
    const weeks = kind === 'week' && !zoomedOut;
    const page = periodAt(weeks ? 'month' : 'year', cursor);
    const title = periodLabel(page, now);
    content = (
      <>
        <div className="mb-2 flex items-center justify-between">
          <StepButton
            label={weeks ? t('listeningStats.previousMonth') : t('listeningStats.previousYear')}
            disabled={page.from <= first}
            onClick={() => turn('previous', page.from - 1)}
          >
            <IoChevronBack aria-hidden="true" />
          </StepButton>
          {kind === 'week' && first < periodAt('month', now).from ? (
            <button
              type="button"
              aria-label={
                weeks
                  ? t('listeningStats.chooseMonth', { month: title })
                  : t('listeningStats.backToWeeks', { year: title })
              }
              onClick={() => turn(weeks ? 'out' : 'in', cursor)}
              className={clsx(
                'flex h-7 items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-on-surface transition-colors hover:bg-menu-hover',
                focusClass,
              )}
            >
              {title}
              <IoChevronDown
                aria-hidden="true"
                className={clsx(
                  'text-xs text-on-surface-variant transition-transform duration-250 motion-reduce:transition-none',
                  !weeks && 'rotate-180',
                )}
              />
            </button>
          ) : (
            <span className="text-[13px] font-semibold text-on-surface">{title}</span>
          )}
          <StepButton
            label={weeks ? t('listeningStats.nextMonth') : t('listeningStats.nextYear')}
            disabled={page.to > now}
            onClick={() => turn('next', page.to)}
          >
            <IoChevronForward aria-hidden="true" />
          </StepButton>
        </div>
        {/* The 4px margin keeps focus outlines from being clipped. */}
        <div className="-m-1">
          <AnimatedMenuBody>
            <div className="relative p-1">
              {/* The leaving page is taken out of the layout, so the height follows the new one. */}
              <AnimatePresence mode="popLayout" initial={false} custom={motionMove}>
                {/* The lasting layer keeps text drawn at its real size: without it, text is drawn at the
                scale a zoom starts from, then visibly redrawn when the animation ends. */}
                <motion.div
                  key={`${page.kind}:${page.from}`}
                  custom={motionMove}
                  variants={pageVariants}
                  initial="enter"
                  animate="shown"
                  exit="exit"
                  transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
                  className="will-change-transform"
                >
                  {weeks ? (
                    <>
                      <div
                        aria-hidden="true"
                        className="grid grid-cols-7 pb-1 text-center text-[11px] text-on-surface-variant"
                      >
                        {periodAt('week', cursor).bars.map(({ from }) => (
                          <span key={from}>{formatDate(from, { weekday: 'narrow' })}</span>
                        ))}
                      </div>
                      <div className="flex flex-col">
                        {monthWeeks(cursor).map((week) => {
                          const { className, ...button } = cell(week);
                          return (
                            <button
                              key={week.from}
                              {...button}
                              aria-label={periodLabel(week, now)}
                              onClick={() => onChange(week)}
                              className={clsx(className, 'group grid grid-cols-7 items-center')}
                            >
                              {week.bars.map((day) => (
                                <span
                                  key={day.from}
                                  className={clsx(
                                    day.from <= now && now < day.to
                                      ? 'font-bold text-primary group-aria-pressed:text-on-primary'
                                      : (day.from < page.from || day.from >= page.to) &&
                                          'opacity-45',
                                  )}
                                >
                                  {new Date(day.from).getUTCDate()}
                                </span>
                              ))}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <div className="grid auto-rows-[2.75rem] grid-cols-3 gap-1">
                      {page.bars.map(({ from }) => {
                        const month = periodAt('month', from);
                        return (
                          <button
                            key={from}
                            {...cell(month)}
                            onClick={() => {
                              if (kind === 'month') {
                                onChange(month);
                                return;
                              }
                              turn('in', from);
                            }}
                          >
                            {formatDate(from, { month: 'short' })}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </AnimatedMenuBody>
        </div>
      </>
    );
  }
  return (
    <div className="relative">
      {content}
      <AnimatePresence initial={false}>
        {period.to <= now && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.22, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            <button
              type="button"
              onClick={() => onChange(periodAt(kind, now))}
              className="mt-2 h-8 w-full rounded-lg text-[13px] font-medium text-primary transition-colors hover:bg-menu-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            >
              {t(CURRENT[kind])}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'flex size-7 items-center justify-center rounded-full text-on-surface transition-colors enabled:hover:bg-on-surface/8 disabled:opacity-30',
        focusClass,
      )}
    >
      {children}
    </button>
  );
}
