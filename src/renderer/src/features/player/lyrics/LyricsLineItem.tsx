import clsx from 'clsx';
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import type { LyricsLine } from '@/types';
import KaraokeText from '@/features/player/lyrics/KaraokeText';
import StaticKaraokeText from '@/features/player/lyrics/StaticKaraokeText';
import LyricsAnnotation from '@/features/player/lyrics/LyricsAnnotation';
import KaraokeWordReflow from '@/features/player/lyrics/KaraokeWordReflow';
import { interludeGapEase } from '@/features/player/lyrics/constants';
import { splitCjkWordsByChar } from '@/features/player/lyrics/lyricCharSplitting';
import { useThemeStore } from '@/store/useThemeStore';

const performanceLyricsFadeDurationMs = 450;

interface LyricsLineItemProps {
  line: LyricsLine;
  isActive: boolean;
  isPast?: boolean;
  isKaraokeActive?: boolean;
  isSeekExiting?: boolean;
  isUserScrolling: boolean;
  pausedScroll: boolean;
  distanceFromActive: number;
  interludeShift: number;
  interludeShiftDurationMs: number;
  lineEndMs: number | null;
  nextLineStartMs?: number | null;
  enableTightHandoffTailCompression?: boolean;
  currentTime: number;
  preciseMsRef: RefObject<number>;
  isPlaying?: boolean;
  playbackSyncKey?: number;
  onSeek: (time: number) => void;
  animatedMotion?: boolean;
  motionDelay?: number;
  variant?: 'side' | 'narrow';
  isBackground?: boolean;
  hasDuetLine?: boolean;
  /** GPU lyrics: this row, while inactive, renders static text instead of KaraokeText. */
  staticInactiveKaraoke?: boolean;
  onBackgroundHeight?: (height: number) => void;
}

let lyricsViewportObserver: IntersectionObserver | null = null;

const getLyricsViewportObserver = () => {
  if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return null;

  lyricsViewportObserver ??= new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      entry.target.toggleAttribute('data-in-lyrics-viewport', entry.isIntersecting);
    });
  });

  return lyricsViewportObserver;
};

function LyricsLineItem({
  line,
  isActive,
  isPast = false,
  isKaraokeActive = isActive,
  isSeekExiting = false,
  isUserScrolling,
  pausedScroll,
  distanceFromActive,
  interludeShift,
  interludeShiftDurationMs,
  lineEndMs,
  nextLineStartMs = null,
  enableTightHandoffTailCompression = false,
  currentTime,
  preciseMsRef,
  isPlaying,
  playbackSyncKey,
  onSeek,
  animatedMotion = false,
  motionDelay = 0,
  isBackground = false,
  hasDuetLine = false,
  staticInactiveKaraoke = false,
  onBackgroundHeight,
}: LyricsLineItemProps) {
  const lyricLineBlendEnabled = useThemeStore((state) => state.lyricLineBlendEnabled);
  const translationVisible = useThemeStore((state) => state.lyricsTranslationVisible);
  const translationLanguage = useThemeStore((state) => state.lyricsTranslationLanguage);
  const romanizationVisible = useThemeStore((state) => state.lyricsRomanizationVisible);
  const cjkCharSplit = useThemeStore(
    (state) => state.lyricCjkCharSplit && state.lyricFloatMode === 'word',
  );
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const interactionRef = useRef<HTMLDivElement | null>(null);
  const pressAnimationRef = useRef<Animation | null>(null);
  const [retainKaraoke, setRetainKaraoke] = useState(isKaraokeActive);
  if (!animatedMotion && isKaraokeActive && line.words.length > 0 && !retainKaraoke) {
    setRetainKaraoke(true);
  }
  useEffect(() => {
    if (animatedMotion || isKaraokeActive || !retainKaraoke) return;
    const timer = window.setTimeout(() => setRetainKaraoke(false), performanceLyricsFadeDurationMs);
    return () => window.clearTimeout(timer);
  }, [animatedMotion, isKaraokeActive, retainKaraoke]);
  useEffect(() => () => pressAnimationRef.current?.cancel(), []);
  const currentMs = currentTime * 1000;
  const restingTextAlpha = lyricLineBlendEnabled ? 0.3 : 0.4;
  const inactiveOpacity =
    isUserScrolling || pausedScroll
      ? lyricLineBlendEnabled
        ? 0.28
        : 0.35
      : Math.max(0.05, 0.17 * 0.77 ** (Math.max(0, distanceFromActive - 1) + (isPast ? 1 : 0)));
  // 抵消静态文字的基础透明度，避免未激活行重复减淡。
  const rowOpacity = isActive
    ? 1
    : inactiveOpacity /
      (!animatedMotion && !isBackground && line.words.length > 0 ? restingTextAlpha : 1);
  const canSeek = line.start_time_ms !== null;
  const karaokeWords = useMemo(
    () => (cjkCharSplit ? splitCjkWordsByChar(line.words ?? [], lineEndMs) : (line.words ?? [])),
    [cjkCharSplit, line.words, lineEndMs],
  );
  const hasWordRomanization = karaokeWords.some((word) => word.romanization?.trim());
  const showWordRomanization = romanizationVisible && hasWordRomanization;
  const shouldRenderKaraoke =
    karaokeWords.length > 0 && (animatedMotion || isKaraokeActive || retainKaraoke);
  // Rows away from the active line are drawn by the GPU canvas from static text, which keeps
  // KaraokeText's line breaks and glyph boxes but none of its per-character compositing layers.
  // Neighbours keep KaraokeText so the next line can fade in and the previous one fade out.
  const staticKaraoke = staticInactiveKaraoke && !isActive && !isKaraokeActive && !isSeekExiting;
  // 背景和声只在主句激活时显示，未激活完全不可见。
  // 内容常驻、未激活时由 visualShifts 上移后续行；active 延迟 60ms 进入（650ms 0.89→1），inactive 立即在 300ms 内缩小淡出。
  const bgTextActive =
    'transition-opacity duration-[650ms] ease-[cubic-bezier(0.61,1,0.88,1)] delay-[60ms] opacity-100';
  const bgTextInactive = 'transition-opacity duration-[300ms] ease-out opacity-0';
  // 独立 scale 层，避免与 animator 的 data-animated-lyrics-scale 冲突。
  const bgScaleActive =
    'transition-transform duration-[650ms] ease-[cubic-bezier(0.61,1,0.88,1)] delay-[60ms] scale-100';
  const bgScaleInactive = 'transition-transform duration-[300ms] ease-out scale-89';
  const handleClick = () => {
    if (line.start_time_ms === null) return;
    // 点击反馈独占内层 transform，不覆盖滚动或激活缩放；快速连点重播而不叠加。
    pressAnimationRef.current?.cancel();
    pressAnimationRef.current =
      interactionRef.current?.animate(
        [
          { transform: 'scale(0.95)', offset: 0 },
          { transform: 'scale(1.01)', offset: 0.6 },
          { transform: 'scale(1)', offset: 1 },
        ],
        { duration: 450, easing: 'ease-out' },
      ) ?? null;
    onSeek(line.start_time_ms / 1000);
  };
  // 背景和声：主行 70% 字号；暗层按 40% 控制，刷白只略微提亮。
  // 此处 text-white/30 仅作继承兜底（无词时被 inline color 覆盖）
  const mainTextClass = isBackground
    ? 'text-[length:var(--np-background-lyric-font-size,clamp(1.24rem,3.32vmin,2.3rem))] text-white/30'
    : 'text-[length:var(--np-lyric-font-size,clamp(1.76rem,4.73vmin,3.26rem))]';
  const translationTextClass = isBackground
    ? 'text-[length:var(--np-background-translation-font-size,clamp(0.9rem,2.4vmin,1.62rem))]'
    : 'text-[length:var(--np-translation-font-size,clamp(1.13rem,2.94vmin,2.02rem))]';
  // 对唱左右分屏：存在对唱行时主行右缩进 15%，对唱行左缩进 15% 并右对齐
  const isDuetRow = line.is_duet === true;
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;

    const observer = getLyricsViewportObserver();
    if (!observer) {
      row.setAttribute('data-in-lyrics-viewport', '');
      return;
    }

    observer.observe(row);
    return () => observer.unobserve(row);
  }, []);

  useEffect(() => {
    if (!isBackground || !onBackgroundHeight) return;
    const row = rowRef.current;
    if (!row) return;
    const report = () => onBackgroundHeight(row.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(row);
    return () => observer.disconnect();
  }, [isBackground, onBackgroundHeight]);
  const className = clsx(
    'lyrics-motion-row w-full',
    canSeek && (!isBackground || isActive) && 'lyrics-hover-target',
    // 背景和声行距压缩：顶部靠近主歌词
    isBackground
      ? '[--lyrics-row-padding-top:calc(var(--np-lyric-font-size,clamp(1.76rem,4.73vmin,3.26rem))*0.22)] [--lyrics-row-padding-bottom:calc(var(--np-lyric-font-size,clamp(1.76rem,4.73vmin,3.26rem))*0.33)]'
      : '[--lyrics-row-padding-top:calc(var(--np-lyric-font-size,clamp(1.76rem,4.73vmin,3.26rem))*0.44)] [--lyrics-row-padding-bottom:var(--lyrics-row-padding-top)]',
    'pt-(--lyrics-row-padding-top) pb-(--lyrics-row-padding-bottom)',
    canSeek ? 'cursor-pointer' : 'cursor-default',
    'text-white',
    isDuetRow
      ? 'text-right pl-[15%] origin-right'
      : 'text-left pl-[clamp(1.2rem,2.2vw,2rem)] origin-left',
    hasDuetLine && !isDuetRow ? 'pr-[15%]' : 'pr-[clamp(1.7rem,3vw,2.9rem)]',
  );
  // 动画模式已有行级虚拟化；挂载行必须提供真实高度，不能用旧尺寸占位参与重测。
  const renderingIsolationStyle: CSSProperties = animatedMotion
    ? {
        contain: 'layout style paint',
        backfaceVisibility: 'hidden',
      }
    : {
        contentVisibility: 'auto',
        contain: 'layout style paint',
        containIntrinsicSize: 'auto 90px',
        backfaceVisibility: 'hidden',
      };
  const targetScale = isActive ? 1 : 0.98;
  const rowTransformOrigin = isDuetRow ? 'right center' : 'left center';
  const MainLyricsText = hasWordRomanization ? KaraokeWordReflow : 'span';
  const content = (
    <div
      data-animated-lyrics-scale={animatedMotion ? '' : undefined}
      className="lyrics-line-scale-layer"
      style={
        animatedMotion
          ? {
              transformOrigin: rowTransformOrigin,
            }
          : {
              opacity: rowOpacity,
              transform: 'scale(' + targetScale + ')',
              transformOrigin: rowTransformOrigin,
              // 保留退出中的逐字树，行透明度过渡结束后再切换为普通文本。
              transition:
                `opacity ${performanceLyricsFadeDurationMs}ms, ` +
                'transform ' +
                interludeShiftDurationMs +
                'ms cubic-bezier(0.25, 1, 0.5, 1)',
            }
      }
    >
      <MainLyricsText
        {...(hasWordRomanization ? { romanizationVisible: showWordRomanization } : {})}
        className={clsx(
          'block font-bold leading-[1.22] relative',
          mainTextClass,
          shouldRenderKaraoke
            ? isBackground
              ? isActive
                ? bgTextActive
                : bgTextInactive
              : 'opacity-100'
            : isBackground
              ? isActive
                ? bgTextActive
                : bgTextInactive
              : 'transition-[opacity,color] duration-500 ease-in-out',
          // 性能模式统一由行透明度控制，避免文字再减淡一次。
          isBackground
            ? undefined
            : !shouldRenderKaraoke && (animatedMotion && !isActive ? 'opacity-30' : 'opacity-100'),
        )}
        style={{
          ...(!shouldRenderKaraoke ? { transitionDelay: `${motionDelay}s` } : {}),
          ...(!animatedMotion && karaokeWords.length > 0
            ? ({
                whiteSpace: 'pre-wrap',
                fontKerning: 'none',
                fontVariantLigatures: 'none',
              } as const)
            : {}),
          // 没有逐字时间的和声保留纯文本透明度。
          color:
            isBackground && (!shouldRenderKaraoke || !animatedMotion)
              ? 'rgba(255,255,255,0.3)'
              : undefined,
        }}
      >
        {!animatedMotion && karaokeWords.length > 0 ? (
          <>
            <span
              style={{
                display: 'block',
                // 与逐字层未唱部分同亮度，层切换不改变基础亮度。
                color: isBackground
                  ? 'rgba(255,255,255,0.3)'
                  : `rgba(255,255,255,${restingTextAlpha})`,
                opacity: isKaraokeActive ? 0 : 1,
                // 激活时立即交给逐字层，避免白色底文盖住尚未唱到的字符。
                transition: isKaraokeActive
                  ? 'none'
                  : `opacity ${performanceLyricsFadeDurationMs}ms`,
              }}
            >
              <StaticKaraokeText
                words={karaokeWords}
                hasWordRomanization={hasWordRomanization}
                showWordRomanization={showWordRomanization}
              />
            </span>
            {shouldRenderKaraoke && (
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: 0,
                  opacity: isKaraokeActive ? 1 : 0,
                  transition: isKaraokeActive
                    ? 'none'
                    : `opacity ${performanceLyricsFadeDurationMs}ms`,
                }}
              >
                <KaraokeText
                  words={karaokeWords}
                  hasWordRomanization={hasWordRomanization}
                  showWordRomanization={showWordRomanization}
                  lineEndMs={lineEndMs}
                  nextLineStartMs={nextLineStartMs}
                  enableTightHandoffTailCompression={enableTightHandoffTailCompression}
                  currentMs={currentMs}
                  preciseMsRef={preciseMsRef}
                  isPlaying={isPlaying}
                  playbackSyncKey={playbackSyncKey}
                  isActive={isKaraokeActive}
                  isFocused={isActive}
                  isSeekExiting={isSeekExiting}
                  glowDisabled={isBackground}
                  fillAlpha={isBackground ? 0.3 : 1}
                />
              </span>
            )}
          </>
        ) : shouldRenderKaraoke && staticKaraoke ? (
          // KaraokeText's resting (dim) colour, without its per-character layers.
          <span
            style={{
              display: 'block',
              color: `rgba(255,255,255,${lyricLineBlendEnabled ? (isBackground ? 0.08 : 0.2) : 0.3})`,
            }}
          >
            <StaticKaraokeText
              words={karaokeWords}
              hasWordRomanization={hasWordRomanization}
              showWordRomanization={showWordRomanization}
            />
          </span>
        ) : shouldRenderKaraoke ? (
          <KaraokeText
            words={karaokeWords}
            hasWordRomanization={hasWordRomanization}
            showWordRomanization={showWordRomanization}
            lineEndMs={lineEndMs}
            nextLineStartMs={nextLineStartMs}
            enableTightHandoffTailCompression={enableTightHandoffTailCompression}
            currentMs={currentMs}
            preciseMsRef={preciseMsRef}
            isPlaying={isPlaying}
            playbackSyncKey={playbackSyncKey}
            isActive={isKaraokeActive}
            isFocused={isActive}
            isSeekExiting={isSeekExiting}
            glowDisabled={isBackground}
            fillAlpha={isBackground ? 0.3 : 1}
          />
        ) : (
          line.text
        )}
      </MainLyricsText>
      {(
        [
          [
            'translation',
            translationLanguage === 'auto'
              ? line.translation
              : (line.translations?.[translationLanguage] ?? line.translation),
          ],
          ['romanization', hasWordRomanization ? null : line.romanization],
        ] as const
      ).map(
        ([kind, text]) =>
          text && (
            <LyricsAnnotation
              key={kind}
              visible={kind === 'translation' ? translationVisible : romanizationVisible}
            >
              <span
                data-lyrics-annotation={kind}
                style={{
                  ...(isBackground && !shouldRenderKaraoke
                    ? {
                        transitionDelay: `${motionDelay}s`,
                      }
                    : {}),
                  // Match the active background vocal's unfilled brightness.
                  color:
                    lyricLineBlendEnabled && isBackground ? 'rgba(255,255,255,0.16)' : undefined,
                }}
                className={clsx(
                  'block font-medium text-white/30',
                  kind === 'romanization'
                    ? clsx(
                        'leading-normal',
                        isBackground
                          ? 'text-(length:--np-background-annotation-font-size,clamp(0.62rem,1.66vmin,1.15rem))'
                          : 'text-(length:--np-annotation-font-size,clamp(0.88rem,2.365vmin,1.63rem))',
                      )
                    : clsx('leading-[1.34] mt-1', translationTextClass),
                  // 译文不单独高亮；和声仍需随主文字出现和退出，避免残留。
                  isBackground && (isActive ? bgTextActive : bgTextInactive),
                )}
              >
                {text}
              </span>
            </LyricsAnnotation>
          ),
      )}
    </div>
  );

  // 背景和声行：独立层承载从小变大过渡（配合文字淡入淡出），
  // 原点随对齐方向（对唱行贴右侧放大），不与 animator 的 scale 层（data-animated-lyrics-scale）冲突
  const renderedContent = isBackground ? (
    <div
      className={clsx(
        'lyrics-bg-scale-layer',
        isDuetRow ? 'origin-right' : 'origin-left',
        isActive ? bgScaleActive : bgScaleInactive,
      )}
      style={{ willChange: 'transform' }}
    >
      {content}
    </div>
  ) : (
    content
  );

  const interactiveContent = (
    <div
      ref={interactionRef}
      className="lyrics-interaction-layer"
      style={{ transformOrigin: rowTransformOrigin }}
    >
      {renderedContent}
    </div>
  );

  if (animatedMotion) {
    return (
      <button
        ref={rowRef}
        type="button"
        onPointerDown={() => pressAnimationRef.current?.cancel()}
        onClick={handleClick}
        disabled={!canSeek}
        style={{
          ...renderingIsolationStyle,
        }}
        className={className}
      >
        {interactiveContent}
      </button>
    );
  }

  return (
    <button
      ref={rowRef}
      type="button"
      onPointerDown={() => pressAnimationRef.current?.cancel()}
      onClick={handleClick}
      disabled={!canSeek}
      style={{
        ...renderingIsolationStyle,
        transform: 'translateY(' + interludeShift + 'px)',
        transition: `transform ${interludeShiftDurationMs}ms cubic-bezier(${interludeGapEase.join(', ')})`,
      }}
      className={className}
    >
      {interactiveContent}
    </button>
  );
}

const areLyricsLineItemPropsEqual = (prev: LyricsLineItemProps, next: LyricsLineItemProps) =>
  prev.line === next.line &&
  prev.isActive === next.isActive &&
  prev.isPast === next.isPast &&
  prev.isKaraokeActive === next.isKaraokeActive &&
  prev.isSeekExiting === next.isSeekExiting &&
  prev.isUserScrolling === next.isUserScrolling &&
  prev.pausedScroll === next.pausedScroll &&
  ((prev.animatedMotion && next.animatedMotion) ||
    prev.distanceFromActive === next.distanceFromActive) &&
  ((prev.animatedMotion && next.animatedMotion) || prev.interludeShift === next.interludeShift) &&
  prev.interludeShiftDurationMs === next.interludeShiftDurationMs &&
  prev.lineEndMs === next.lineEndMs &&
  prev.nextLineStartMs === next.nextLineStartMs &&
  prev.enableTightHandoffTailCompression === next.enableTightHandoffTailCompression &&
  prev.preciseMsRef === next.preciseMsRef &&
  prev.isPlaying === next.isPlaying &&
  prev.playbackSyncKey === next.playbackSyncKey &&
  prev.onSeek === next.onSeek &&
  prev.animatedMotion === next.animatedMotion &&
  ((prev.animatedMotion && next.animatedMotion && (prev.line.words?.length ?? 0) > 0) ||
    prev.motionDelay === next.motionDelay) &&
  prev.variant === next.variant &&
  prev.isBackground === next.isBackground &&
  prev.hasDuetLine === next.hasDuetLine &&
  prev.staticInactiveKaraoke === next.staticInactiveKaraoke;

export default memo(LyricsLineItem, areLyricsLineItemPropsEqual);
