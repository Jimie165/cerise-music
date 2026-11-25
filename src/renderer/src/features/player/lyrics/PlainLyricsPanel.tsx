import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { LyricsDocument } from '@/types';
import LyricsScrollbar from '@/features/player/scrollbar/LyricsScrollbar';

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

  const viewportTop = Math.max(0, topInset - 48);
  const contentTop = topInset - viewportTop;
  const maskImage =
    variant === 'narrow' && narrowControlsVisible
      ? 'linear-gradient(to bottom, rgba(0, 0, 0, var(--plain-lyrics-top-alpha, 1)), black 32px, black calc(100% - var(--np-controls-fade)), transparent calc(100% - var(--np-controls-clip)))'
      : variant === 'side'
        ? // 侧栏只需顶部渐隐（底部由面板遮罩负责）；视口上沿高出封面 48px，渐隐覆盖这段留白。
          'linear-gradient(to bottom, rgba(0, 0, 0, var(--plain-lyrics-top-alpha, 1)), black 48px)'
        : 'linear-gradient(to bottom, rgba(0, 0, 0, var(--plain-lyrics-top-alpha, 1)), black 32px, black calc(100% - clamp(4rem, 10vh, 7rem)), rgba(0, 0, 0, 0.5) calc(100% - clamp(2rem, 5vh, 3.5rem)), transparent calc(100% - 1rem))';

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      <div
        ref={viewportRef}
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
          clipPath:
            variant === 'narrow' && narrowControlsVisible
              ? 'inset(0 0 min(var(--np-controls-clip), 100%) 0)'
              : undefined,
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
            : { top: viewportTop, maskImage, WebkitMaskImage: maskImage }
        }
      />
    </div>
  );
}
