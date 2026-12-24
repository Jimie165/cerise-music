import { useTranslation } from 'react-i18next';
import { useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { toast } from 'react-hot-toast';
import { IoChevronForward } from 'react-icons/io5';
import i18n from '@/i18n/index';
import CoverImage from '@/components/common/CoverImage';
import CustomTooltip from '@/components/common/CustomTooltip';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import PageContainer from '@/components/layout/PageContainer';
import ArtistPortrait from '@/features/library/components/ArtistPortrait';
import { buildAlbums, buildArtists } from '@/features/library/utils/grouping';
import { openGroupedArtist, openSongAlbum } from '@/features/library/libraryNavigation';
import PeriodNavigator from '@/features/settings/components/PeriodNavigator';
import { SettingsGroup, SettingsSegmented } from '@/features/settings/components/SettingsControls';
import {
  formatDate,
  listenedByHour,
  listenedIn,
  periodAnchor,
  periodAt,
  scaleMax,
  summarize,
  wallClock,
  type Period,
  type PeriodKind,
} from '@/features/settings/listeningPeriods';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useLoad } from '@/hooks/useLoad';
import {
  historyService,
  type ListeningHours,
  type ListeningRange,
  type SongListeningStats,
} from '@/services/historyService';
import { canOpenSongAlbum, canOpenSongArtist } from '@/utils/musicItemUtils';
import type { SongMetadata } from '@/types';

type StatsSong = SongMetadata & { stats: SongListeningStats };
type RankingKind = 'songs' | 'artists' | 'albums';

/** Entries shown at first and added by each "show more". */
const PAGE = 10;
const loadFailed = () => toast.error(i18n.t('errors.loadListeningStats'));

function formatListened(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1 && ms > 0) return i18n.t('listeningStats.lessThanMinute');
  if (minutes < 60) return i18n.t('listeningStats.minutes', { minutes });
  const hours = Math.floor(minutes / 60);
  return minutes % 60
    ? i18n.t('listeningStats.hoursMinutes', { hours, minutes: minutes % 60 })
    : i18n.t('listeningStats.hours', { hours });
}

const barLabel = (kind: PeriodKind, { from }: ListeningRange): string =>
  kind === 'year'
    ? formatDate(from, { year: 'numeric', month: 'long' })
    : formatDate(from, { month: 'long', day: 'numeric', weekday: 'long' });

function barTick(kind: PeriodKind, { from }: ListeningRange, index: number): string {
  if (kind === 'week') return formatDate(from, { weekday: 'narrow' });
  if (kind === 'year') return formatDate(from, { month: 'short' });
  return index % 7 === 0 ? String(index + 1) : '';
}

interface Bar {
  value: number;
  label: string;
  /** Shown above the label in the callout. */
  weekday?: string;
  /** The label and weekday as one text. */
  name?: string;
  tick: string;
  /** Nothing was played, so there is nothing to call out or select. */
  disabled?: boolean;
}

/** Bars over a grid, with the hovered one called out, as in Screen Time. */
function BarChart({
  bars,
  height,
  average,
  selected = null,
  onSelect,
}: {
  bars: Bar[];
  height: number;
  average?: number;
  selected?: number | null;
  onSelect?: (index: number) => void;
}) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState<number | null>(null);
  const max = scaleMax(bars.map((bar) => bar.value));
  const hoveredBar = hovered === null ? undefined : bars.at(hovered);
  const hoveredX = (((hovered ?? 0) + 0.5) / bars.length) * 100;
  return (
    <div className="pr-16 pb-5 [--chart-accent:#34c759] dark:[--chart-accent:#30d158]">
      <div className="relative" style={{ height }}>
        <div
          aria-hidden="true"
          className="absolute inset-0 text-[11px] text-on-surface-variant tabular-nums"
        >
          {[0, 25, 50, 75, 100].map((bottom) => (
            <div
              key={bottom}
              className="absolute inset-x-0 h-px bg-outline-variant"
              style={{ bottom: `${bottom}%` }}
            />
          ))}
          {bars.map(
            (bar, index) =>
              bar.tick && (
                <div
                  key={index}
                  className="absolute top-0 -bottom-5 flex items-end border-l border-dashed border-outline-variant pl-1.5 leading-4 whitespace-nowrap"
                  style={{ left: `${(index / bars.length) * 100}%` }}
                >
                  {bar.tick}
                </div>
              ),
          )}
          <div className="absolute top-0 -bottom-5 left-full border-l border-dashed border-outline-variant" />
          <span className="absolute top-0 left-full ml-2 -translate-y-1/2 whitespace-nowrap">
            {formatListened(max)}
          </span>
          <span className="absolute bottom-0 left-full ml-2 translate-y-1/2">0</span>
        </div>
        <div className="absolute inset-0 flex">
          {bars.map((bar, index) => {
            const column = (
              <span
                className={clsx(
                  'w-1/2 min-w-[min(100%,0.75rem)] rounded-t-[3px] starting:h-0! starting:min-h-0! transition-[height,min-height,opacity] duration-300 ease-out motion-reduce:transition-none',
                  hovered === index ? 'bg-(--chart-accent)' : 'bg-primary',
                  selected !== null && selected !== index && hovered !== index && 'opacity-30',
                )}
                style={{
                  height: `${(bar.value / max) * 100}%`,
                  minHeight: bar.value ? 2 : 0,
                }}
              />
            );
            const columnClass = 'flex size-full items-end justify-center px-px';
            const text = t('listeningStats.bar', {
              label: bar.name ?? bar.label,
              time: formatListened(bar.value),
            });
            return (
              <div
                // Bars keep their place between periods, so their heights animate.
                key={index}
                onPointerEnter={() => setHovered(bar.disabled ? null : index)}
                onPointerLeave={() => setHovered(null)}
                className="h-full min-w-0 flex-1"
              >
                {onSelect ? (
                  <button
                    type="button"
                    aria-label={text}
                    aria-pressed={selected === index}
                    disabled={bar.disabled}
                    onClick={() => onSelect(index)}
                    className={clsx(
                      columnClass,
                      'rounded focus-visible:outline-2 focus-visible:outline-primary',
                    )}
                  >
                    {column}
                  </button>
                ) : (
                  <div className={columnClass}>
                    <span className="sr-only">{text}</span>
                    {column}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {average ? (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div
              className="absolute inset-x-0 translate-y-1/2 border-t-2 border-dotted border-(--chart-accent)"
              style={{ bottom: `${(average / max) * 100}%` }}
            />
            {/* Kept a line of text away from the scale labels at both ends. */}
            <span
              className="absolute left-full ml-2 translate-y-1/2 whitespace-nowrap text-[11px] font-medium text-(--chart-accent)"
              style={{ bottom: `clamp(14px, ${(average / max) * 100}%, 100% - 14px)` }}
            >
              {t('listeningStats.average')}
            </span>
          </div>
        ) : null}
        {hoveredBar && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div
              className="absolute -top-2 w-0.5 -translate-x-1/2 bg-(--chart-accent)"
              style={{ left: `${hoveredX}%`, bottom: `${(hoveredBar.value / max) * 100}%` }}
            />
            <div className="absolute inset-x-0 bottom-full mb-2 @container">
              {/* Centred on its bar, except where that would leave the card. */}
              <div
                className={clsx(
                  'flex w-max rounded-md bg-(--chart-accent) px-2 text-white tabular-nums',
                  hoveredBar.weekday ? 'items-end gap-2 py-1.5' : 'flex-col py-1',
                )}
                style={{
                  transform: `translateX(clamp(-0.5rem, ${hoveredX}cqw - 50%, 100cqw + 4rem - 100%))`,
                }}
              >
                <div className="text-xs leading-4">
                  {hoveredBar.weekday && <p className="opacity-80">{hoveredBar.weekday}</p>}
                  <p>{hoveredBar.label}</p>
                </div>
                <p className="text-[17px] leading-5">{formatListened(hoveredBar.value)}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface RankingEntry {
  key: string;
  title: string;
  subtitle?: string;
  cover: ReactNode;
  listened: number;
  plays: number;
  playsDetail?: string;
  onOpen?: () => void;
  onPlay?: () => void;
  menu?: ReactNode;
}

function RankingRow({ entry, max }: { entry: RankingEntry; max: number }) {
  const { t } = useTranslation();
  const { title, subtitle, onOpen, onPlay } = entry;
  const plays = (
    <span className="text-xs text-on-surface-variant">
      {t('listeningStats.plays', { count: entry.plays })}
    </span>
  );
  const content = (
    <>
      <div className="size-11 shrink-0">{entry.cover}</div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] text-on-surface">
          <span className="font-medium">{title}</span>
          {subtitle && <span className="text-on-surface-variant"> · {subtitle}</span>}
        </p>
        <div className="mt-1.5 flex items-center gap-2">
          {/* The longest bar leaves room for its own time label. */}
          <span
            aria-hidden="true"
            className="h-1.5 min-w-1.5 rounded-full bg-primary"
            style={{ width: `calc((100% - 7.5rem) * ${entry.listened / max})` }}
          />
          <span className="whitespace-nowrap text-xs text-on-surface-variant tabular-nums">
            {formatListened(entry.listened)}
          </span>
        </div>
      </div>
      {entry.playsDetail ? (
        <CustomTooltip text={entry.playsDetail} className="shrink-0 tabular-nums">
          {plays}
        </CustomTooltip>
      ) : (
        <span className="shrink-0 tabular-nums">{plays}</span>
      )}
    </>
  );
  const rowClass =
    'group flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors duration-150 hover:bg-on-surface/8 active:bg-on-surface/10';
  if (onOpen)
    return (
      <button
        type="button"
        onClick={onOpen}
        className={clsx(
          rowClass,
          'cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary',
        )}
      >
        {content}
        <IoChevronForward aria-hidden="true" className="shrink-0 text-on-surface-variant" />
      </button>
    );
  return (
    <div data-music-context-target className={rowClass} onDoubleClick={onPlay}>
      {content}
      {entry.menu}
    </div>
  );
}

function Ranking({ songs }: { songs: StatsSong[] }) {
  const { t } = useTranslation();
  const { playSong } = usePlaybackActions();
  const [kind, setKind] = useState<RankingKind>('songs');
  const [visible, setVisible] = useState(PAGE);

  const entries = useMemo<RankingEntry[]>(() => {
    const sorted = [...songs].sort((a, b) => b.stats.listened_ms - a.stats.listened_ms);
    const albumCover = (path: string | null) => (
      <CoverImage
        src={path}
        className="size-full rounded-cover-sm"
        iconClassName="text-base opacity-40"
        thumbnail={128}
      />
    );
    if (kind === 'songs')
      return sorted.map((song, index) => {
        const { stats } = song;
        const onPlay = () => {
          void playSong({
            song,
            index,
            playlist: sorted,
            options: { restartIfCurrent: true },
          }).catch(console.error);
        };
        return {
          key: String(song.id),
          title: song.title,
          subtitle: song.artist,
          cover: (
            <SongCoverOverlay song={song} className="size-full rounded-cover-sm" onPlay={onPlay} />
          ),
          listened: stats.listened_ms,
          plays: stats.play_count,
          playsDetail: t('listeningStats.playsDetail', {
            listens: stats.listen_count,
            completed: stats.completed_count,
            skips: stats.skip_count,
          }),
          onPlay,
          menu: (
            <SmartMusicContextMenu
              items={song}
              context="other"
              hideSelect
              variant="clean"
              onPlay={onPlay}
              tooltipText={t('common.more')}
              buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary!"
            />
          ),
        };
      });

    const statsById = new Map(songs.map((song) => [song.id, song.stats]));
    const totals = (group: SongMetadata[]) => ({
      listened: group.reduce((sum, song) => sum + statsById.get(song.id)!.listened_ms, 0),
      plays: group.reduce((sum, song) => sum + statsById.get(song.id)!.play_count, 0),
    });
    const list: RankingEntry[] =
      kind === 'artists'
        ? buildArtists(sorted).map((artist) => {
            return {
              key: artist.name,
              title: artist.name,
              cover: (
                <ArtistPortrait
                  artist={artist}
                  className="size-full"
                  iconClassName="text-base opacity-40"
                  thumbnail={128}
                />
              ),
              ...totals(artist.songs),
              onOpen: artist.songs.some(canOpenSongArtist)
                ? () => openGroupedArtist(artist.songs, { name: artist.name })
                : undefined,
            };
          })
        : buildAlbums(sorted, 'name').map((album) => {
            const song = album.songs.find(canOpenSongAlbum);
            return {
              key: `${album.name}\0${album.artist}`,
              title: album.name,
              subtitle: album.artist,
              cover: albumCover(album.cover),
              ...totals(album.songs),
              onOpen: song && (() => openSongAlbum(song)),
            };
          });
    return list.sort((a, b) => b.listened - a.listened);
  }, [songs, kind, playSong, t]);

  return (
    <SettingsGroup footer={t('listeningStats.rankingInfo')}>
      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
        <h2 className="text-sm font-semibold text-on-surface">{t('listeningStats.mostPlayed')}</h2>
        <SettingsSegmented
          label={t('listeningStats.ranking')}
          value={kind}
          onChange={(next) => {
            setKind(next);
            setVisible(PAGE);
          }}
          options={[
            { value: 'songs', label: t('common.songs') },
            { value: 'artists', label: t('common.artists') },
            { value: 'albums', label: t('common.albums') },
          ]}
        />
      </div>
      {entries.slice(0, visible).map((entry) => (
        <RankingRow key={entry.key} entry={entry} max={entries[0].listened} />
      ))}
      {entries.length > visible && (
        <div className="flex justify-center px-3.5 py-2">
          <button
            type="button"
            onClick={() => setVisible((count) => count + PAGE)}
            className="settings-control rounded-md px-3 py-1 text-[13px] font-medium text-on-surface"
          >
            {t('common.showMore')}
          </button>
        </div>
      )}
    </SettingsGroup>
  );
}

/** Listening history in the manner of Screen Time; selecting a bar narrows the page to it. */
export default function ListeningStatsPage() {
  const { t } = useTranslation();
  const [now] = useState(() => wallClock(new Date()));
  const [period, setPeriod] = useState(() => periodAt('week', now));
  // Kept while switching between kinds, so going to the month and back returns to the same week.
  const [anchor, setAnchor] = useState(now);
  const [selected, setSelected] = useState<number | null>(null);
  const scope = selected === null ? period : period.bars[selected];
  // Results stay with the range they were loaded for, so the old ones show until the next arrive.
  const [report, setReport] = useState<{ period: Period; data: ListeningHours } | null>(null);
  const [ranking, setRanking] = useState<StatsSong[] | null>(null);

  useLoad(
    `${period.kind}:${period.from}`,
    async () => ({
      period,
      data: await historyService.listeningHours({
        from: periodAt(period.kind, period.from - 1).from,
        to: period.to,
      }),
    }),
    setReport,
    { onError: loadFailed },
  );
  useLoad(
    `${scope.from}:${scope.to}`,
    async () => (await historyService.songStats(scope)).filter((song) => song.stats.play_count > 0),
    setRanking,
    { onError: loadFailed },
  );

  const first = report?.data.first ?? null;
  const show = (next: Period, at = periodAnchor(next, now, first)) => {
    setPeriod(next);
    setAnchor(at);
    setSelected(null);
  };
  const showKind = (kind: PeriodKind) => {
    let time = anchor;
    if (selected !== null)
      time =
        period.kind === 'year'
          ? periodAnchor(periodAt('month', scope.from), now, first)
          : scope.from;
    show(periodAt(kind, time), time);
  };

  return (
    <div className="relative">
      <DetailScrollHeader className="-mb-8" />
      <div className="pt-6">
        <PageContainer title={t('listeningStats.title')} className="even-inset">
          <div className="mx-auto w-full max-w-170 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SettingsSegmented
                label={t('listeningStats.range')}
                value={period.kind}
                onChange={showKind}
                options={[
                  { value: 'week', label: t('listeningStats.week') },
                  { value: 'month', label: t('listeningStats.month') },
                  { value: 'year', label: t('listeningStats.year') },
                ]}
              />
              <PeriodNavigator
                period={period}
                now={now}
                first={first}
                onChange={(next) => show(next)}
              />
            </div>
            {report && (
              <Overview
                period={report.period}
                data={report.data}
                now={now}
                selected={
                  report.period.kind === period.kind && report.period.from === period.from
                    ? selected
                    : null
                }
                onSelect={(index) => setSelected((current) => (current === index ? null : index))}
              />
            )}
            {ranking && ranking.length > 0 && <Ranking songs={ranking} />}
          </div>
        </PageContainer>
      </div>
    </div>
  );
}

function Overview({
  period,
  data,
  now,
  selected,
  onSelect,
}: {
  period: Period;
  data: ListeningHours;
  now: number;
  selected: number | null;
  onSelect: (index: number) => void;
}) {
  const { t } = useTranslation();
  const { total, average, change } = summarize(period, data, now);
  const bar = selected === null ? null : period.bars[selected];
  // Seen from a period still in progress, the previous one is last week, month or year.
  const previous =
    period.to > now
      ? ({ week: 'lastWeek', month: 'lastMonth', year: 'lastYear' } as const)[period.kind]
      : period.kind;
  const values = period.bars.map((range) => listenedIn(data.hours, range));
  const byHour = listenedByHour(data.hours, bar ?? period);

  if (!total)
    return (
      <SettingsGroup>
        <p className="px-3.5 py-16 text-center text-[13px] text-on-surface-variant">
          {t('listeningStats.empty')}
        </p>
      </SettingsGroup>
    );
  return (
    <>
      <SettingsGroup>
        <div className="px-3.5 pt-3.5 pb-3">
          <p className="text-[13px] text-on-surface-variant">
            {bar
              ? barLabel(period.kind, bar)
              : t(
                  period.kind === 'year'
                    ? 'listeningStats.monthlyAverage'
                    : 'listeningStats.dailyAverage',
                )}
          </p>
          <div className="mb-13 flex flex-wrap items-baseline justify-between gap-x-3">
            <p className="text-[28px] leading-tight font-semibold tracking-[-0.02em] text-on-surface tabular-nums">
              {formatListened(bar ? values[selected!] : average)}
            </p>
            {!bar && change !== null && (
              <p className="text-[13px] text-on-surface-variant tabular-nums">
                {change
                  ? t(`listeningStats.${change > 0 ? 'more' : 'less'}.${previous}`, {
                      percent: Math.abs(change),
                    })
                  : t(`listeningStats.same.${previous}`)}
              </p>
            )}
          </div>
          <BarChart
            key={period.kind}
            height={150}
            average={average}
            selected={selected}
            onSelect={onSelect}
            bars={period.bars.map((range, index) => ({
              value: values[index],
              ...(period.kind === 'year'
                ? { label: barLabel(period.kind, range) }
                : {
                    label: formatDate(range.from, { month: 'long', day: 'numeric' }),
                    weekday: formatDate(range.from, { weekday: 'long' }),
                    name: barLabel(period.kind, range),
                  }),
              tick: barTick(period.kind, range, index),
              disabled: !values[index],
            }))}
          />
        </div>
        <div className="flex items-center justify-between px-3.5 py-3 text-sm text-on-surface">
          <span>{t('listeningStats.total')}</span>
          <span className="text-on-surface-variant tabular-nums">{formatListened(total)}</span>
        </div>
      </SettingsGroup>
      <SettingsGroup>
        <div className="px-3.5 pt-3 pb-3">
          <h2 className="mb-13 text-sm font-semibold text-on-surface">
            {t('listeningStats.byHour')}
          </h2>
          <BarChart
            height={80}
            bars={byHour.map((value, hour) => ({
              value,
              label: t('listeningStats.hour', { hour }),
              tick: hour % 6 === 0 ? t('listeningStats.hourTick', { hour }) : '',
              disabled: !value,
            }))}
          />
        </div>
      </SettingsGroup>
    </>
  );
}
