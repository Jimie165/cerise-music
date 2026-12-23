import { DialogPanel, DialogBackdrop } from '@/components/common/DialogSurface';
import { useState, useEffect } from 'react';
import { Dialog, DialogTitle } from '@headlessui/react';
import { IoClose } from 'react-icons/io5';
import { usePlayerStore } from '@/store/usePlayerStore';
import { fileService } from '@/services/fileService';
import { formatTime } from '@/utils/time';
import type { SongMetadata } from '@/types';
import CoverImage from '@/components/common/CoverImage';
import { audioQualityLabel, dolbyName } from '@/features/online-music/audioQuality';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { musicProviders, type MusicProvider } from '@/features/online-music/types';

interface InfoDialogProps {
  isOpen: boolean;
  onClose: () => void;
  song?: SongMetadata | null;
  title?: string;
  description?: string;
}

export default function InfoDialog({
  isOpen,
  onClose,
  song,
  title = '属性',
  description,
}: InfoDialogProps) {
  const storeMetadata = usePlayerStore((state) => state.metadata);
  const initialMetadata = song || storeMetadata;

  const [fullMetadata, setFullMetadata] = useState<
    | (SongMetadata & { quality?: string; source_provider?: MusicProvider; source_path?: string })
    | null
  >(null);
  const [metadataError, setMetadataError] = useState('');
  const requestedQuality = useOnlineMusicSettings((state) =>
    initialMetadata?.path ? state.qualityFor(initialMetadata.path) : state.quality,
  );
  const preferDolbyAtmos = useOnlineMusicSettings((state) => state.preferDolbyAtmos);
  const playingQuality = usePlayerStore((state) =>
    state.metadata?.path === initialMetadata?.path ? state.audioQuality : null,
  );
  const playbackSessionId = usePlayerStore((state) =>
    state.metadata?.path === initialMetadata?.path ? state.playbackSessionId : 0,
  );

  useEffect(() => {
    if (!isOpen || description !== undefined || !initialMetadata?.path) return;
    let cancelled = false;
    const read = async (): Promise<void> => {
      setMetadataError('');
      try {
        const details = initialMetadata.online
          ? await onlineMusicService.audioDetails(
              initialMetadata.online,
              requestedQuality,
              preferDolbyAtmos,
            )
          : await fileService.getMetadata(initialMetadata.path ?? '');
        if (!cancelled)
          setFullMetadata({
            ...initialMetadata,
            ...details,
            id: initialMetadata.id ?? ('id' in details ? details.id : undefined),
          });
      } catch (error) {
        if (!cancelled) {
          setFullMetadata(initialMetadata);
          setMetadataError(
            initialMetadata.online ? '音源信息暂时无法读取，请稍后重试' : '文件信息暂时无法读取',
          );
        }
        console.error('Failed to fetch metadata details', error);
      }
    };
    void Promise.resolve().then(() => {
      if (!cancelled) void read();
    });
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    initialMetadata,
    requestedQuality,
    preferDolbyAtmos,
    playingQuality,
    playbackSessionId,
    description,
  ]);

  const displayMeta = fullMetadata?.path === initialMetadata?.path ? fullMetadata : initialMetadata;
  const onlineQuality = fullMetadata?.path === initialMetadata?.path ? fullMetadata?.quality : null;
  const quality = playingQuality || onlineQuality;
  // A Dolby source is labelled by how it plays; its format is Atmos either way.
  const audioFormat = dolbyName(quality) ? '杜比全景声' : quality && audioQualityLabel(quality);
  const sourceProvider =
    fullMetadata?.path === initialMetadata?.path ? fullMetadata?.source_provider : undefined;
  const sourcePath =
    fullMetadata?.path === initialMetadata?.path ? fullMetadata?.source_path : undefined;

  const formatSize = (bytes?: number): string => {
    if (!bytes) return '未知';
    const mb = bytes / 1024 / 1024;
    return `${mb.toFixed(2)} MB`;
  };

  const formatBitrate = (bps?: number): string => {
    if (!bps) return '未知';
    return `${bps} kbps`;
  };

  const formatSampleRate = (hz?: number): string => {
    if (!hz) return '未知';
    return `${hz} Hz`;
  };

  const formatChannels = (channels?: number): string => {
    if (!channels) return '未知';
    if (channels === 1) return '1 (单声道)';
    if (channels === 2) return '2 (立体声)';
    if (channels === 6) return '5.1 (环绕声)';
    if (channels === 8) return '7.1 (环绕声)';
    return `${channels} (多声道)`;
  };

  return (
    <Dialog open={isOpen} onClose={onClose} className="relative z-999">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-black/30 backdrop-blur-sm transition-opacity duration-300 ease-out data-closed:opacity-0"
      />

      <div className="fixed inset-0 flex w-screen items-center justify-center p-3 sm:p-4">
        <DialogPanel
          transition
          className="w-[min(42rem,calc(100vw-1.5rem))] max-h-[calc(100vh-1.5rem)] transform overflow-hidden rounded-2xl bg-surface p-4 sm:w-full sm:max-w-2xl sm:max-h-[calc(100vh-2rem)] sm:p-6 lg:p-8 text-left align-middle shadow-xl border border-(--dialog-outline-color) transition-all duration-300 ease-out data-closed:scale-95 data-closed:opacity-0 flex flex-col"
        >
          <div className="flex justify-between items-start mb-4 sm:mb-6 gap-4 shrink-0">
            <DialogTitle
              as="h3"
              className="text-xl font-bold leading-6 text-on-surface whitespace-nowrap"
            >
              {title}
            </DialogTitle>
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="text-on-surface-variant hover:text-on-surface transition-colors p-1 rounded-full hover:bg-on-surface/10"
            >
              <IoClose className="text-2xl" />
            </button>
          </div>

          {description !== undefined ? (
            <p className="overflow-y-auto whitespace-pre-line text-sm leading-7 text-on-surface-variant">
              {description}
            </p>
          ) : (
            <>
              <div className="space-y-5 sm:space-y-6 overflow-y-auto pr-1 sm:pr-2 min-h-0 overscroll-contain">
                <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start">
                  <div className="w-32 h-32 sm:w-40 sm:h-40 rounded-cover-lg bg-surface-container overflow-hidden shadow-md shrink-0 border border-(--dialog-outline-color)">
                    <CoverImage
                      song={displayMeta}
                      className="w-full h-full"
                      iconClassName="text-5xl"
                    />
                  </div>

                  <div className="flex-1 grid grid-cols-[auto_1fr] gap-x-3 sm:gap-x-4 gap-y-3 text-[13px] w-full items-center">
                    <div className="text-on-surface-variant text-left sm:text-right font-medium">
                      标题
                    </div>
                    <div className="font-semibold text-on-surface select-text break-all text-base">
                      {displayMeta?.title || '未知'}
                    </div>

                    <div className="text-on-surface-variant text-left sm:text-right font-medium">
                      艺人
                    </div>
                    <div className="text-on-surface select-text break-all">
                      {displayMeta?.artist || '未知'}
                    </div>

                    <div className="text-on-surface-variant text-left sm:text-right font-medium">
                      专辑
                    </div>
                    <div className="text-on-surface select-text break-all">
                      {displayMeta?.album || '未知'}
                    </div>

                    <div className="text-on-surface-variant text-left sm:text-right font-medium">
                      时长
                    </div>
                    <div className="text-on-surface font-mono">
                      {formatTime(displayMeta?.duration || 0)}
                    </div>
                  </div>
                </div>

                <div className="h-px bg-on-surface/10 w-full" />

                <div className="grid grid-cols-[auto_1fr] gap-x-4 sm:gap-x-6 gap-y-2 text-xs w-full">
                  {displayMeta?.online && (
                    <>
                      <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                        来源
                      </div>
                      <div className="text-on-surface select-text">
                        {musicProviders.find((provider) => provider.id === sourceProvider)?.name ??
                          (metadataError ? '未知' : '正在读取')}
                      </div>
                      <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                        音频格式
                      </div>
                      <div className="text-on-surface select-text">{audioFormat || '正在读取'}</div>
                    </>
                  )}
                  <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                    文件大小
                  </div>
                  <div className="text-on-surface font-mono select-text">
                    {formatSize(displayMeta?.size)}
                  </div>

                  <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                    {displayMeta?.online ? '平均比特率' : '比特率'}
                  </div>
                  <div className="text-on-surface font-mono select-text">
                    {formatBitrate(displayMeta?.bitrate)}
                  </div>

                  <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                    采样率
                  </div>
                  <div className="text-on-surface font-mono select-text">
                    {formatSampleRate(displayMeta?.sample_rate)}
                  </div>

                  {/* An online track describes its format, not its file layout. */}
                  {!displayMeta?.online && (
                    <>
                      <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                        位深
                      </div>
                      <div className="text-on-surface font-mono select-text">
                        {displayMeta?.bit_depth ? `${displayMeta.bit_depth} bit` : '未知'}
                      </div>

                      <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                        声道
                      </div>
                      <div className="text-on-surface font-mono select-text">
                        {formatChannels(displayMeta?.channels)}
                      </div>
                    </>
                  )}

                  <div className="text-on-surface-variant text-left sm:text-right whitespace-nowrap">
                    路径
                  </div>
                  <div className="text-on-surface font-mono select-text break-all">
                    {displayMeta?.online
                      ? (sourcePath ?? (metadataError ? '未知' : '正在读取'))
                      : displayMeta?.path || '未知'}
                  </div>
                </div>
              </div>

              {metadataError && (
                <output className="mt-3 block text-xs text-on-surface-variant">
                  {metadataError}
                </output>
              )}
            </>
          )}
        </DialogPanel>
      </div>
    </Dialog>
  );
}
