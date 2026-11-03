import { useEffect, useState } from 'react';
import { IoRefresh } from 'react-icons/io5';
import type { CoreProbe } from '@shared/playback';
import { SettingsGroup, SettingsRow } from '@/features/settings/components/SettingsControls';

type ProbeViewState =
  | { status: 'loading' }
  | { status: 'ready'; data: CoreProbe }
  | { status: 'error'; message: string };

async function fetchCoreProbe(): Promise<ProbeViewState> {
  try {
    if (typeof window.cerise?.probeCore !== 'function') {
      return { status: 'error', message: 'IPC Bridge 不可用' };
    }
    const result = await window.cerise.probeCore();
    if (!result.ok) {
      return {
        status: 'error',
        message: `${result.error.code}: ${result.error.message}`,
      };
    }
    return { status: 'ready', data: result.value };
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知 IPC 错误';
    return { status: 'error', message };
  }
}

export default function NativeCoreSection() {
  const [probe, setProbe] = useState<ProbeViewState>({ status: 'loading' });

  const handleRefresh = async (): Promise<void> => {
    setProbe({ status: 'loading' });
    const next = await fetchCoreProbe();
    setProbe(next);
  };

  useEffect(() => {
    let cancelled = false;
    void fetchCoreProbe().then((next) => {
      if (!cancelled) setProbe(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <SettingsGroup
      title="原生音频核心 (C++23 Sidecar)"
      footer="Cerise Music 使用独立的 C++23 音频与媒体引擎处理高解析度音频与元数据。"
    >
      <SettingsRow
        label="核心进程状态"
        description={
          probe.status === 'loading'
            ? '正在检测原生 C++23 进程通信...'
            : probe.status === 'error'
              ? `连接异常：${probe.message}`
              : `${probe.data.engine} · 协议 v${probe.data.protocolVersion}`
        }
      >
        <div className="flex items-center gap-2">
          <span
            className={
              probe.status === 'ready'
                ? 'inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[12px] font-medium text-emerald-600 dark:text-emerald-400'
                : probe.status === 'loading'
                  ? 'inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[12px] font-medium text-amber-600 dark:text-amber-400'
                  : 'inline-flex items-center gap-1.5 rounded-full bg-red-500/12 px-2.5 py-0.5 text-[12px] font-medium text-red-600 dark:text-red-400'
            }
          >
            <span
              className={
                probe.status === 'ready'
                  ? 'size-1.5 rounded-full bg-emerald-500'
                  : probe.status === 'loading'
                    ? 'size-1.5 rounded-full bg-amber-500'
                    : 'size-1.5 rounded-full bg-red-500'
              }
            />
            {probe.status === 'ready' ? '在线' : probe.status === 'loading' ? '检测中' : '未就绪'}
          </span>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={probe.status === 'loading'}
            className="settings-control inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[12px] font-medium text-on-surface disabled:opacity-45"
          >
            <IoRefresh className="text-[14px]" />
            重新检测
          </button>
        </div>
      </SettingsRow>

      {probe.status === 'ready' && (
        <>
          <SettingsRow label="C++ 标准版本" description="编译工具链所使用的 C++ 标准">
            <span className="font-mono text-[12px] text-on-surface-variant">
              {probe.data.cppStandard}
            </span>
          </SettingsRow>
          <SettingsRow label="引擎能力集" description="当前核心支持的解码与播放特性">
            <span className="font-mono text-[12px] text-on-surface-variant">
              {probe.data.capabilities.join(', ') || 'default'}
            </span>
          </SettingsRow>
        </>
      )}
    </SettingsGroup>
  );
}
