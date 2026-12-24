import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { IoChevronForward } from 'react-icons/io5';
import { toast } from 'react-hot-toast';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import CoverImage from '@/components/common/CoverImage';
import { historyService } from '@/services/historyService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useDialogStore } from '@/store/useDialogStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import type { SongMetadata } from '@/types';
import { errorMessage } from '@/utils/errorMessage';

/** Songs shown at first and added by each "show more". */
const PAGE = 10;
const buttonClass =
  'settings-control rounded-md px-3 py-1 text-[13px] font-medium text-on-surface transition-transform active:scale-[0.97] disabled:cursor-wait disabled:text-on-surface-variant';

function ListeningHistoryGroup() {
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
      .catch((error: unknown) => toast.error(errorMessage(error, 'loadHistorySettings')));
  }, [setEnabled]);

  const toggle = (next: boolean) => {
    setEnabled(next);
    historyService.setEnabled(next).catch((error: unknown) => {
      setEnabled(!next);
      toast.error(errorMessage(error, 'saveSettings'));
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
      toast.error(errorMessage(error, 'exportHistory'));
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
          toast.success('收听历史已清除');
        } catch (error) {
          toast.error(errorMessage(error, 'clearHistory'));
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
      <button
        type="button"
        onClick={() => useNavigationStore.getState().push({ type: 'listening_stats' })}
        className="flex min-h-11 w-full items-center justify-between gap-4 px-3.5 py-2.5 text-left text-sm text-on-surface transition-colors hover:bg-on-surface/4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        收听统计
        <IoChevronForward aria-hidden="true" className="shrink-0 text-on-surface-variant" />
      </button>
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
      .catch((error: unknown) => toast.error(errorMessage(error, 'loadDislikedSongs')));
  }, [dislikedPaths]);

  const restoreAll = () =>
    openDeleteConfirm(
      [],
      async () => {
        try {
          await clearDisliked();
          toast.success('已全部取消减少推荐');
        } catch (error) {
          toast.error(errorMessage(error, 'undoSuggestLess'));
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
                    toast.error(errorMessage(error, 'undoSuggestLess')),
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
  return (
    <>
      <ListeningHistoryGroup />
      <SuggestLessGroup />
    </>
  );
}
