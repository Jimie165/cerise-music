import { MdMusicNote, MdFolderOpen, MdCloudQueue } from 'react-icons/md';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';

interface EmptyStateProps {
  onOpenFile?: () => void;
  onOpenFolder?: () => void;
}

export default function EmptyState({ onOpenFolder }: EmptyStateProps) {
  const navigate = useNavigationStore((state) => state.navigate);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);

  return (
    <div className="flex flex-col items-center justify-center rounded-[14px] border border-on-surface/[0.06] dark:border-white/[0.06] bg-surface-container/45 py-20 px-6 text-center">
      <div className="mb-4 flex size-14 items-center justify-center rounded-[14px] bg-gradient-to-b from-[#FF4B63] to-[#FA233B] text-white shadow-md">
        <MdMusicNote className="text-3xl" />
      </div>
      <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-on-surface">
        开始聆听你的音乐
      </h3>
      <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-on-surface-variant">
        添加本地音乐文件夹或探索在线曲库，最近播放的歌曲、专辑与播放列表都会显示在这里。
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        {onOpenFolder && (
          <button
            type="button"
            onClick={onOpenFolder}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-primary px-3.5 text-[13px] font-semibold text-on-primary shadow-xs hover:opacity-90 active:scale-98 transition-all"
          >
            <MdFolderOpen className="text-[16px]" />
            <span>打开音乐文件夹</span>
          </button>
        )}
        {onlineEnabled && (
          <button
            type="button"
            onClick={() => navigate('online-music')}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-on-surface/[0.06] dark:bg-white/[0.08] px-3.5 text-[13px] font-medium text-on-surface hover:bg-on-surface/[0.10] dark:hover:bg-white/[0.12] transition-colors"
          >
            <MdCloudQueue className="text-[16px] text-primary" />
            <span>探索在线音乐</span>
          </button>
        )}
      </div>
    </div>
  );
}
