import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { IoPlay } from 'react-icons/io5';
import { toast } from 'react-hot-toast';
import {
  SettingsGroup,
  SettingsRow,
  SettingsPopup,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import CoverImage from '@/components/common/CoverImage';
import CustomTooltip from '@/components/common/CustomTooltip';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { historyService, type SongListeningStats } from '@/services/historyService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useDialogStore } from '@/store/useDialogStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { SongMetadata } from '@/types';

type StatsSong = SongMetadata & { stats: SongListeningStats };
type SortKey = 'plays' | 'time' | 'recent';

/** Songs shown at first and added by each "show more". */
const PAGE = 10;
const buttonClass =
  'settings-control rounded-md px-3 py-1 text-[13px] font-medium text-on-surface transition-transform active:scale-[0.97] disabled:cursor-wait disabled:text-on-surface-variant';
const failure = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

const sorters: Record<SortKey, (a: StatsSong, b: StatsSong) => number> = {
  plays: (a, b) =>
    b.stats.play_count - a.stats.play_count || b.stats.listened_ms - a.stats.listened_ms,
  time: (a, b) => b.stats.listened_ms - a.stats.listened_ms,
  recent: (a, b) => b.stats.last_played_at - a.stats.last_played_at,
};

function formatListened(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '不到 1 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} 小时 ${minutes % 60} 分钟` : `${hours} 小时`;
}

function formatLastPlayed(timestamp: number): string {
  const date = new Date(timestamp);
  const today = new Date();
  if (date.toDateString() === today.toDateString())
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return date.toLocaleDateString('zh-CN', {
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
    month: 'numeric',
    day: 'numeric',
  });
}

function ListeningHistoryGroup({ onCleared }: { onCleared: () => void }) {
  const openDeleteConfirm = useDialogStore((s) => s.openDeleteConfirm);
  const enabled = useOnlineMusicSettings((s) => s.listeningHistory);
  const setEnabled = useOnlineMusicSettings((s) => s.setListeningHistory);
  const personalized = useOnlineMusicSettings((s) => s.personalized);
  const setPersonalized = useOnlineMusicSettings((s) => s.setPersonalized);
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    historyService
      .getSettings()
      .then((settings) => {
        setEnabled(settings.enabled);
      })
      .catch((error: unknown) => toast.error(failure(error, '读取收听历史设置失败')));
  }, [setEnabled]);

  const toggle = (next: boolean) => {
    setEnabled(next);
    historyService.setEnabled(next).catch((error: unknown) => {
      setEnabled(!next);
      toast.error(failure(error, '保存设置失败'));
    });
  };
  const exportHistory = async () => {
    setExporting(true);
    try {
      const data = await historyService.export();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `cerise-listening-history-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(failure(error, '导出失败'));
    } finally {
      setExporting(false);
    }
  };
  const clearHistory = () =>
    openDeleteConfirm(
      [],
      async () => {
        try {
          await historyService.clear();
          onCleared();
          toast.success('收听历史已清除');
        } catch (error) {
          toast.error(failure(error, '清除失败'));
        }
      },
      '将删除所有播放、播放失败、反馈与搜索记录。收藏、不感兴趣、播放列表和播放队列不受影响。此操作无法撤销。',
      '清除收听历史',
      '清除',
    );

  return (
    <SettingsGroup title="收听历史与推荐">
      <SettingsRow
        label="使用收听历史"
        description="在本机记录播放与操作行为，用于收听统计与个性化推荐"
      >
        <SettingsSwitch label="使用收听历史" checked={enabled} onChange={toggle} />
      </SettingsRow>
      <AnimatePresence initial={false}>
        {enabled && (
          <motion.div
            key="personalized-recommendations"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            <SettingsRow label="个性化推荐" description="使用本机个性化推荐替换在线平台的默认推荐">
              <SettingsSwitch
                label="个性化推荐"
                checked={personalized}
                onChange={setPersonalized}
              />
            </SettingsRow>
          </motion.div>
        )}
      </AnimatePresence>
      <SettingsRow label="导出收听历史">
        <button
          type="button"
          onClick={() => void exportHistory()}
          disabled={exporting}
          className={buttonClass}
        >
          {exporting ? '导出中…' : '导出'}
        </button>
      </SettingsRow>
      <SettingsRow label="清除收听历史">
        <button type="button" onClick={clearHistory} className={buttonClass}>
          清除
        </button>
      </SettingsRow>
    </SettingsGroup>
  );
}

function Summary({ songs, action }: { songs: StatsSong[]; action: ReactNode }) {
  const plays = songs.reduce((sum, song) => sum + song.stats.play_count, 0);
  const listened = songs.reduce((sum, song) => sum + song.stats.listened_ms, 0);
  const items = [
    { label: '播放次数', value: String(plays) },
    { label: '收听时长', value: formatListened(listened) },
    { label: '听过的歌曲', value: `${songs.length} 首` },
  ];
  return (
    <div className="flex items-center gap-3 px-3.5 py-3">
      <dl className="grid min-w-0 flex-1 grid-cols-3">
        {items.map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="text-xs text-on-surface-variant">{item.label}</dt>
            <dd className="truncate text-[17px] font-semibold text-on-surface tabular-nums">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
      {action}
    </div>
  );
}

function StatsRow({ song, rank, onPlay }: { song: StatsSong; rank: number; onPlay: () => void }) {
  const { stats } = song;
  const detail = [
    formatListened(stats.listened_ms),
    stats.skip_count ? `跳过 ${stats.skip_count} 次` : null,
    formatLastPlayed(stats.last_played_at),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      data-music-context-target
      className="group flex items-center gap-3 px-3.5 py-2"
      onDoubleClick={onPlay}
    >
      <span className="w-6 shrink-0 text-right text-xs text-on-surface-variant tabular-nums">
        {rank}
      </span>
      <div className="relative size-9 shrink-0 overflow-hidden rounded-cover-sm">
        <CoverImage
          song={song}
          className="size-full"
          iconClassName="text-base opacity-40"
          thumbnail={128}
        />
        <button
          type="button"
          aria-label={`播放 ${song.title}`}
          onClick={onPlay}
          className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        >
          <IoPlay aria-hidden="true" />
        </button>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-on-surface">{song.title}</p>
        <p className="truncate text-xs text-on-surface-variant">
          {song.artist} · {detail}
        </p>
      </div>
      <CustomTooltip
        text={`共收听 ${stats.listen_count} 次，完整播放 ${stats.completed_count} 次`}
        className="shrink-0"
      >
        <span className="text-[13px] font-semibold text-on-surface tabular-nums">
          {stats.play_count} 次
        </span>
      </CustomTooltip>
      <SmartMusicContextMenu
        items={song}
        context="other"
        hideSelect
        variant="clean"
        onPlay={onPlay}
        tooltipText="更多操作"
        buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary!"
      />
    </div>
  );
}

function ListeningStatsGroup({ songs }: { songs: StatsSong[] | null }) {
  const { playSong } = usePlaybackActions();
  const [sort, setSort] = useState<SortKey>('plays');
  const [visible, setVisible] = useState(PAGE);
  const sorted = useMemo(() => (songs ? [...songs].sort(sorters[sort]) : []), [songs, sort]);

  if (!songs) return null;
  return (
    <SettingsGroup title="收听统计" footer="播放次数只计入听满 30 秒或半首歌的播放。">
      {songs.length === 0 ? (
        <p className="px-3.5 py-6 text-center text-[13px] text-on-surface-variant">
          还没有收听记录
        </p>
      ) : (
        <>
          <Summary
            songs={songs}
            action={
              <SettingsPopup
                label="排序方式"
                value={sort}
                onChange={(next) => {
                  setSort(next);
                  setVisible(PAGE);
                }}
                options={[
                  { value: 'plays', label: '按播放次数' },
                  { value: 'time', label: '按收听时长' },
                  { value: 'recent', label: '按最近播放' },
                ]}
              />
            }
          />
          {sorted.slice(0, visible).map((song, index) => (
            <StatsRow
              key={song.id}
              song={song}
              rank={index + 1}
              onPlay={() => {
                void playSong({
                  song,
                  index,
                  playlist: sorted,
                  options: { restartIfCurrent: true },
                }).catch(console.error);
              }}
            />
          ))}
          {sorted.length > visible && (
            <div className="flex justify-center px-3.5 py-2">
              <button
                type="button"
                onClick={() => setVisible((count) => count + PAGE)}
                className={buttonClass}
              >
                展开更多（还有 {sorted.length - visible} 首）
              </button>
            </div>
          )}
        </>
      )}
    </SettingsGroup>
  );
}

function SuggestLessGroup() {
  const dislikedPaths = useLibraryStore((s) => s.dislikedPaths);
  const setDisliked = useLibraryStore((s) => s.setDisliked);
  const clearDisliked = useLibraryStore((s) => s.clearDisliked);
  const openDeleteConfirm = useDialogStore((s) => s.openDeleteConfirm);
  const [songs, setSongs] = useState<SongMetadata[] | null>(null);
  const [visible, setVisible] = useState(PAGE);
  // The store's set is the authority; reload the details whenever it changes.
  useEffect(() => {
    historyService
      .dislikedSongs()
      .then(setSongs)
      .catch((error: unknown) => toast.error(failure(error, '读取减少推荐的歌曲失败')));
  }, [dislikedPaths]);

  const restoreAll = () =>
    openDeleteConfirm(
      [],
      async () => {
        try {
          await clearDisliked();
          toast.success('已全部取消减少推荐');
        } catch (error) {
          toast.error(failure(error, '操作失败'));
        }
      },
      `将取消全部 ${songs?.length ?? 0} 首歌曲的减少推荐标记，它们之后会正常参与推荐。`,
      '全部取消减少推荐',
      '全部取消',
    );

  if (!songs) return null;
  return (
    <SettingsGroup title="减少推荐的歌曲">
      {songs.length === 0 ? (
        <p className="px-3.5 py-6 text-center text-[13px] text-on-surface-variant">
          没有标记为减少推荐的歌曲
        </p>
      ) : (
        <>
          <SettingsRow label={`共 ${songs.length} 首`}>
            <button type="button" onClick={restoreAll} className={buttonClass}>
              全部取消减少推荐
            </button>
          </SettingsRow>
          {songs.slice(0, visible).map((song) => (
            <div key={song.id} className="flex items-center gap-3 px-3.5 py-2">
              <div className="size-9 shrink-0 overflow-hidden rounded-cover-sm">
                <CoverImage
                  song={song}
                  className="size-full"
                  iconClassName="text-base opacity-40"
                  thumbnail={128}
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-on-surface">{song.title}</p>
                <p className="truncate text-xs text-on-surface-variant">{song.artist}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDisliked([song], false).catch((error: unknown) =>
                    toast.error(failure(error, '操作失败')),
                  );
                }}
                className={buttonClass}
              >
                取消减少推荐
              </button>
            </div>
          ))}
          {songs.length > visible && (
            <div className="flex justify-center px-3.5 py-2">
              <button
                type="button"
                onClick={() => setVisible((count) => count + PAGE)}
                className={buttonClass}
              >
                展开更多（还有 {songs.length - visible} 首）
              </button>
            </div>
          )}
        </>
      )}
    </SettingsGroup>
  );
}

export default function PersonalizationSection() {
  const [songs, setSongs] = useState<StatsSong[] | null>(null);
  const load = useCallback(() => {
    historyService
      .songStats()
      // Only songs with at least one counted play are listed and summarised.
      .then((all) => setSongs(all.filter((song) => song.stats.play_count > 0)))
      .catch((error: unknown) => toast.error(failure(error, '读取收听统计失败')));
  }, []);
  useEffect(load, [load]);

  return (
    <>
      <ListeningHistoryGroup onCleared={() => setSongs([])} />
      <ListeningStatsGroup songs={songs} />
      <SuggestLessGroup />
    </>
  );
}
