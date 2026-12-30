import i18n from '@/i18n/index';
import type { ListeningHours, ListeningRange } from '@/services/historyService';

export type PeriodKind = 'week' | 'month' | 'year';

export interface Period extends ListeningRange {
  kind: PeriodKind;
  /** Days of a week or month, months of a year. */
  bars: ListeningRange[];
}

export const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The local date and time as if it were UTC, so days are always 24 hours long. */
export const wallClock = (date: Date): number => date.getTime() - date.getTimezoneOffset() * 60_000;

/** The week (from Monday), month or year containing a wall-clock time. */
export function periodAt(kind: PeriodKind, time: number): Period {
  const date = new Date(time);
  const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
  let edges: number[];
  if (kind === 'week') {
    const monday = day - ((date.getUTCDay() + 6) % 7);
    edges = Array.from({ length: 8 }, (_, index) => Date.UTC(year, month, monday + index));
  } else if (kind === 'month') {
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    edges = Array.from({ length: days + 1 }, (_, index) => Date.UTC(year, month, index + 1));
  } else {
    edges = Array.from({ length: 13 }, (_, index) => Date.UTC(year, index, 1));
  }
  return {
    kind,
    from: edges[0],
    to: edges.at(-1)!,
    bars: edges.slice(0, -1).map((from, index) => ({ from, to: edges[index + 1] })),
  };
}

export const formatDate = (time: number, options: Intl.DateTimeFormatOptions) =>
  new Date(time).toLocaleDateString(i18n.language, { ...options, timeZone: 'UTC' });

export function periodLabel({ kind, from, to }: Period, now: number): string {
  if (kind === 'year') return formatDate(from, { year: 'numeric' });
  if (kind === 'month') return formatDate(from, { year: 'numeric', month: 'long' });
  const last = to - DAY;
  const thisYear = periodAt('year', now);
  const options: Intl.DateTimeFormatOptions = {
    ...(from >= thisYear.from && to <= thisYear.to ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
  };
  // English merges what both ends share: "Dec 21 – 27, 2026".
  if (i18n.language === 'en')
    return new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }).formatRange(from, last);
  // The standard Chinese range is all slashes ("2026/12/21"), so each end is written out instead.
  return `${formatDate(from, options)} – ${formatDate(last, options)}`;
}

/** The time to stay at when another kind of period is opened from this one. */
export function periodAnchor(period: Period, now: number, first: number | null): number {
  if (period.from <= now && now < period.to) return now;
  // A week across two months belongs to the one with more of its days.
  const time = period.kind === 'week' ? period.from + 3 * DAY : period.from;
  return Math.max(time, first ?? time);
}

/** Weeks with at least one day in the month containing a wall-clock time. */
export function monthWeeks(time: number): Period[] {
  const month = periodAt('month', time);
  const weeks: Period[] = [];
  for (let from = month.from; from < month.to; from = weeks.at(-1)!.to)
    weeks.push(periodAt('week', from));
  return weeks;
}

export const listenedIn = (hours: ListeningHours['hours'], { from, to }: ListeningRange): number =>
  hours.reduce(
    (sum, { hour, listened_ms }) =>
      hour * HOUR >= from && hour * HOUR < to ? sum + listened_ms : sum,
    0,
  );

/** Listening by hour of the day, summed over the range. */
export function listenedByHour(hours: ListeningHours['hours'], range: ListeningRange): number[] {
  const result = Array.from({ length: 24 }, () => 0);
  for (const { hour, listened_ms } of hours)
    if (hour * HOUR >= range.from && hour * HOUR < range.to) result[hour % 24] += listened_ms;
  return result;
}

/** Average per bar and the change against the previous period, over recorded time only. */
export function summarize(period: Period, { first, hours }: ListeningHours, now: number) {
  const total = listenedIn(hours, period);
  const start = first ?? now;
  const bars = period.bars.filter((bar) => bar.from <= now && bar.to > start).length;
  const previous = periodAt(period.kind, period.from - 1);
  const previousTotal = listenedIn(hours, previous);
  // Compared per day, so a period still in progress is measured against a full one fairly.
  // A previous period that recording only partly covers has nothing fair to compare with.
  const comparable = start < previous.from + DAY && previousTotal > 0;
  const days = (Math.min(period.to, now - (now % DAY) + DAY) - period.from) / DAY;
  const previousDays = (previous.to - previous.from) / DAY;
  return {
    total,
    average: bars ? total / bars : 0,
    change: comparable
      ? Math.round((total / days / (previousTotal / previousDays) - 1) * 100)
      : null,
  };
}

const SCALE_HOURS = [
  1 / 6,
  1 / 3,
  0.5,
  1,
  2,
  4,
  6,
  8,
  10,
  12,
  16,
  20,
  24,
  30,
  40,
  60,
  80,
  100,
  120,
  160,
  200,
  300,
  400,
  600,
  800,
];

/** A round chart maximum whose half is round as well. */
export const scaleMax = (values: number[]): number => {
  const max = Math.max(...values) / HOUR;
  // A month of nonstop listening is 744 hours, so the last step is never exceeded.
  return (SCALE_HOURS.find((hours) => hours >= max) ?? SCALE_HOURS.at(-1)!) * HOUR;
};
