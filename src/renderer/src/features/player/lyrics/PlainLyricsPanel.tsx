import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { LyricsDocument } from '@/types';
import LyricsScrollbar from '@/features/player/scrollbar/LyricsScrollbar';
import {
  narrowControlsClipPath,
  narrowControlsCoverStops,
  underControlsAlpha,
  useNarrowControlsMaskRef,
} from '@/features/player/now-playing/shared/panelMask';

// 控件下方保留控件隐藏时的两段底部渐隐，整体透明度随控件淡入降低。
const narrowPlainLyricsMaskImage = `linear-gradient(to bottom, rgba(0, 0, 0, var(--plain-lyrics-top-alpha, 1)), black 32px, ${narrowControlsCoverStops}, ${underControlsAlpha(1)} calc(100% - clamp(4rem, 10vh, 7rem)), ${underControlsAlpha(0.5)} calc(100% - clamp(2rem, 5vh, 3.5rem)), transparent calc(100% - 1rem))`;

interface PlainLyricsPanelProps {
  lyricsDocument: LyricsDocument | null;
  coverShellRef?: RefObject<HTMLDivElement | null>;
  status: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  variant?: 'side' | 'narrow';
  narrowControlsVisible?: boolean;
}

export default function PlainLyricsPanel({
  lyricsDocument,
  status,
  coverShellRef,
  variant = 'side',
  narrowControlsVisible = true,
}: PlainLyricsPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const viewportRefWithMask = useNarrowControlsMaskRef(viewportRef);
  const [topInset, setTopInset] = useState(8);
  useLayoutEffect(() => {
    const cover = coverShellRef?.current;
    const panel = containerRef.current?.closest('[data-lyrics-panel]');
    if (!cover || !panel) return;
    const update = () =>
      setTopInset(
        Math.max(0, cover.getBoundingClientRect().top - panel.getBoundingClientRect().top),
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(cover);
    observer.observe(panel);
    if (cover.parentElement) observer.observe(cover.parentElement);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [coverShellRef, status]);

  if (status !== 'ready' || !lyricsDocument?.lines.length) return null;

  const displayLines = (lyricsDocument?.lines ?? []).flatMap((line) =>
    line.text.replace(/\r\n?/g, '\n').split('\n'),
  );

  const scrollbarTop = Math.max(0, topInset - 48);
  // 侧栏视口从面板上沿开始、首行以内边距对齐封面，上下渐隐都交给面板遮罩，与带时间轴的歌词一致。
  const viewportTop = variant === 'side' ? 0 : scrollbarTop;
  const contentTop = topInset - viewportTop;
  const maskImage = variant === 'narrow' ? narrowPlainLyricsMaskImage : undefined;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      <div
        ref={viewportRefWithMask}
        className="plain-lyrics-scroll overflow-y-auto wrap-break-word pl-[clamp(1.2rem,2.2vw,2rem)] pr-[clamp(1.7rem,3vw,2.9rem)] text-left font-bold text-[clamp(1.125rem,2.35vmin,1.5rem)] leading-[1.65] text-white"
        onScroll={(event) => {
          const viewport = event.currentTarget;
          containerRef.current?.style.setProperty(
            '--plain-lyrics-top-alpha',
            String(1 - Math.min(1, Math.max(0, viewport.scrollTop) / 32)),
          );
        }}
        style={{
          marginTop: viewportTop,
          height: `calc(100% - ${viewportTop}px)`,
          maskImage,
          WebkitMaskImage: maskImage,
          ...(variant === 'narrow' && {
            clipPath: narrowControlsClipPath,
          }),
        }}
      >
        <div
          className="pb-24"
          style={{
            paddingTop: contentTop,
            paddingBottom:
              variant === 'narrow' && narrowControlsVisible ? 'var(--np-controls-fade)' : undefined,
          }}
        >
          {displayLines.map((line, index) => (
            <div key={index} className="whitespace-pre-wrap" style={{ minHeight: '1.65em' }}>
              {line}
            </div>
          ))}
        </div>
      </div>
      <LyricsScrollbar
        viewportRef={viewportRef}
        style={
          variant === 'narrow'
            ? {
                top: viewportTop,
                bottom: narrowControlsVisible ? 'var(--np-controls-fade)' : '1.5rem',
                transition: 'bottom 300ms ease-out, opacity 250ms ease',
              }
            : { top: scrollbarTop }
        }
      />
    </div>
  );
}
