import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import i18n from 'i18next';

registerHooks({
  resolve: (specifier, context, next) =>
    next(
      specifier.startsWith('@/')
        ? pathToFileURL(resolve('src/renderer/src', specifier.slice(2) + '.ts')).href
        : specifier,
      context,
    ),
});

interface Range {
  from: number;
  to: number;
}
interface Period extends Range {
  bars: Range[];
}
type Hours = { hour: number; listened_ms: number }[];
const {
  HOUR,
  listenedByHour,
  monthWeeks,
  periodAnchor,
  periodAt,
  periodLabel,
  scaleMax,
  summarize,
} = (await import(
  pathToFileURL(resolve('src/renderer/src/features/settings/listeningPeriods.ts')).href
)) as {
  HOUR: number;
  listenedByHour: (hours: Hours, range: Range) => number[];
  monthWeeks: (time: number) => Period[];
  periodAnchor: (period: Period, now: number, first: number | null) => number;
  periodAt: (kind: 'week' | 'month' | 'year', time: number) => Period;
  periodLabel: (period: Period, now: number) => string;
  scaleMax: (values: number[]) => number;
  summarize: (
    period: Period,
    data: { first: number | null; hours: Hours },
    now: number,
  ) => { total: number; average: number; change: number | null };
};

const at = (year: number, month: number, day: number, hour = 0) =>
  Date.UTC(year, month - 1, day, hour);
const listen = (time: number, hours: number) => ({
  hour: time / HOUR,
  listened_ms: hours * HOUR,
});

await test('periods start on Monday, the 1st and January, and join without gaps', () => {
  const week = periodAt('week', at(2026, 12, 20, 23));
  assert.deepEqual([week.from, week.to, week.bars.length], [at(2026, 12, 14), at(2026, 12, 21), 7]);
  assert.equal(periodAt('week', week.to).from, week.to);
  assert.equal(periodAt('week', at(2027, 1, 1)).from, at(2026, 12, 28));
  const february = periodAt('month', at(2028, 2, 10));
  assert.deepEqual([february.to, february.bars.length], [at(2028, 3, 1), 29]);
  assert.equal(periodAt('month', at(2026, 1, 1) - 1).from, at(2025, 12, 1));
  assert.equal(periodAt('year', at(2026, 12, 31, 23)).to, at(2027, 1, 1));
});

await test('a week names the year at both ends unless it is entirely in this year', () => {
  const years = (time: number, now: number) =>
    periodLabel(periodAt('week', time), now).match(/\d{4}/g) ?? [];
  const crossing = at(2026, 12, 31);
  assert.deepEqual(years(crossing, crossing), ['2026', '2027']);
  assert.deepEqual(years(crossing, at(2027, 1, 5)), ['2026', '2027']);
  assert.deepEqual(years(at(2026, 12, 22), crossing), []);
  assert.deepEqual(years(at(2026, 12, 22), at(2027, 1, 1)), ['2026', '2026']);
});

await test('an English week merges the month and year its ends share', async () => {
  await i18n.changeLanguage('en');
  // The standard format puts thin spaces around the dash.
  const label = (time: number, now: number) =>
    periodLabel(periodAt('week', time), now).replace(/\s/g, ' ');
  const now = at(2027, 1, 5);
  assert.equal(label(at(2026, 12, 31), now), 'Dec 28, 2026 – Jan 3, 2027');
  assert.equal(label(at(2026, 12, 22), now), 'Dec 21 – 27, 2026');
  assert.equal(label(at(2026, 12, 1), now), 'Nov 30 – Dec 6, 2026');
  assert.equal(label(at(2026, 12, 22), at(2026, 12, 31)), 'Dec 21 – 27');
  await i18n.changeLanguage('zh-CN');
});

await test('a month lists every week touching it, once', () => {
  const starts = (time: number) => monthWeeks(time).map((week) => week.from);
  assert.deepEqual(starts(at(2026, 12, 22)), [
    at(2026, 11, 30),
    at(2026, 12, 7),
    at(2026, 12, 14),
    at(2026, 12, 21),
    at(2026, 12, 28),
  ]);
  // February 2027 starts on a Monday and fills exactly four weeks; August 2026 touches six.
  assert.equal(starts(at(2027, 2, 28)).length, 4);
  assert.equal(starts(at(2026, 8, 1)).length, 6);
});

await test('switching between kinds stays near the period being viewed', () => {
  const now = at(2026, 12, 22, 12);
  const first = at(2026, 11, 5, 9);
  const anchor = (kind: 'week' | 'month' | 'year', time: number) =>
    periodAnchor(periodAt(kind, time), now, first);
  assert.equal(anchor('year', now), now);
  assert.equal(anchor('week', at(2026, 12, 9)), at(2026, 12, 10));
  // The week of 30 November is mostly December.
  assert.equal(periodAt('month', anchor('week', at(2026, 11, 30))).from, at(2026, 12, 1));
  // November opens at its first recorded week rather than an empty one before it.
  assert.equal(anchor('month', at(2026, 11, 20)), first);
});

await test('averages cover recorded days and compare only with a fully recorded period', () => {
  const now = at(2026, 12, 15, 12);
  const week = periodAt('week', now);
  const hours = [
    listen(at(2026, 12, 7, 9), 7),
    listen(at(2026, 12, 14, 9), 3),
    listen(at(2026, 12, 15, 9), 1),
  ];
  // Two days in: 2 hours a day against last week's 1.
  const current = summarize(week, { first: at(2026, 12, 7, 9), hours }, now);
  assert.deepEqual(current, { total: 4 * HOUR, average: 2 * HOUR, change: 100 });
  assert.equal(summarize(week, { first: at(2026, 12, 9), hours }, now).change, null);
  // Recording began today, so the average is today's alone.
  const started = summarize(week, { first: at(2026, 12, 15, 9), hours: hours.slice(2) }, now);
  assert.equal(started.average, HOUR);
  assert.equal(listenedByHour(hours, week)[9], 4 * HOUR);
});

await test('the chart scale is a round value at or above the tallest bar', () => {
  assert.equal(scaleMax([0, 0.9 * HOUR]), HOUR);
  assert.equal(scaleMax([4 * HOUR]), 4 * HOUR);
  assert.equal(scaleMax([744 * HOUR]), 800 * HOUR);
});
