import { useEffect, useRef } from 'react';
import { listenDesktopEvent } from '@/services/eventService';
import {
  RECENT_REPORT_COUNT,
  SILENT_PULSE_FRAME,
  type PulseFrame,
} from '@/features/player/now-playing/background/audioResponse';
import { audioService } from '@/services/audioService';

export function usePulseLevel(enabled: boolean) {
  const levelRef = useRef<PulseFrame>(SILENT_PULSE_FRAME);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const connect = async () => {
      unlisten = await listenDesktopEvent<{
        readonly generation: number;
        readonly reports: readonly number[];
        readonly sent_at_ms: number;
      }>('audio:pulse', (event) => {
        if (disposed || !enabledRef.current) return;
        const { generation, reports, sent_at_ms } = event.payload;
        const previous = levelRef.current;
        if (generation < previous.generation) return;
        // Keep the newest reports across events; render frames may skip events.
        const history = generation === previous.generation ? previous.recent : [];
        const transitAge = Math.max(0, Date.now() - sent_at_ms);
        levelRef.current = {
          generation,
          recent: [...SILENT_PULSE_FRAME.recent, ...history, ...reports].slice(
            -RECENT_REPORT_COUNT,
          ),
          receivedAt: performance.now() - transitAge,
        };
      });
      if (disposed) {
        unlisten();
      }
    };

    void connect().catch((error) => {
      console.error('音乐律动背景连接失败', error);
    });

    return () => {
      disposed = true;
      unlisten?.();
      levelRef.current = SILENT_PULSE_FRAME;
      void audioService.setReactiveBackgroundEnabled(false);
    };
  }, []);

  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) levelRef.current = SILENT_PULSE_FRAME;
    void audioService.setReactiveBackgroundEnabled(enabled).catch((error) => {
      console.error('音乐律动背景状态更新失败', error);
    });
  }, [enabled]);

  return levelRef;
}
