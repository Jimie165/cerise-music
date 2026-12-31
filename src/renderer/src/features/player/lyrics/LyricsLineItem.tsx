import { useTranslation } from 'react-i18next';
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
import { lineLiftReleaseMs, lyricAlphas } from '@/features/player/lyrics/constants';
import { lineChangeEasing } from '@/features/player/lyrics/performanceLyricsScroll';
import { splitCjkWordsByChar } from '@/features/player/lyrics/lyricCharSplitting';
import { useThemeStore } from '@/store/useThemeStore';
import { lineTranslation } from '@/utils/lyrics/lineTranslation';

// 行激活时很快变亮，唱完后慢慢变暗。
const lineFadeIn = 'opacity var(--lyric-fade-in)';
const lineFadeOut = 'opacity var(--lyric-fade-out)';
// 动画中的字停在小数像素上，静态文字对齐整像素；趁字将要落稳时交叉淡化，避免替换时跳动。
// 静态文字只过渡颜色：过渡 opacity 会让它成为独立图层，结束时又跳一次。
const restReturn = `350ms linear ${lineLiftReleaseMs - 350}ms`;
// 背景和声的弹簧，按时间等距采样：出现为刚度 30、阻尼 9，略有回弹；消失为临界阻尼、响应 0.2 秒。
const backgroundSpringIn =
  '1200ms linear(0, 0.045, 0.15, 0.282, 0.418, 0.545, 0.657, 0.751, 0.826, 0.884, 0.928, 0.959, 0.981, 0.995, 1.004, 1.008, 1.01, 1.011, 1.01, 1.009, 1)';
const backgroundSpringOut =
  '280ms linear(0, 0.131, 0.358, 0.562, 0.715, 0.821, 0.89, 0.934, 0.96, 0.977, 0.986, 0.992, 0.995, 0.997, 1)';

interface LyricsLineItemProps {
  line: LyricsLine;
  isActive: boolean;
  isKaraokeActive?: boolean;
  isSeekExiting?: boolean;
  interludeShift: number;
  interludeShiftDurationMs: number;
  interludeShiftDelayMs?: number;
  /** 性能模式按距离减淡未激活行；动画模式由动画器直接写入。 */
  rowOpacity?: number;
  lineEndMs: number | null;
  nextLineStartMs?: number | null;
  enableTightHandoffTailCompression?: boolean;
  currentTime: number;
  preciseMsRef: RefObject<number>;
  isPlaying?: boolean;
  playbackSyncKey?: number;
  onSeek: (time: number) => void;
  animatedMotion?: boolean;
  variant?: 'side' | 'narrow';
  isBackground?: boolean;
  hasDuetLine?: boolean;
  /** This row, while inactive, renders static text instead of KaraokeText. */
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
  isKaraokeActive = isActive,
  isSeekExiting = false,
  interludeShift,
  interludeShiftDurationMs,
  interludeShiftDelayMs = 0,
  rowOpacity = 1,
  lineEndMs,
  nextLineStartMs = null,
  enableTightHandoffTailCompression = false,
  currentTime,
  preciseMsRef,
  isPlaying,
  playbackSyncKey,
  onSeek,
  animatedMotion = false,
  isBackground = false,
  hasDuetLine = false,
  staticInactiveKaraoke = false,
  onBackgroundHeight,
}: LyricsLineItemProps) {
  const { i18n } = useTranslation();
  const lyricLineBlendEnabled = useThemeStore((state) => state.lyricLineBlendEnabled);
  const lyricAlpha = lyricAlphas[lyricLineBlendEnabled ? 'blended' : 'plain'];
  const translationVisible = useThemeStore((state) => state.lyricsTranslationVisible);
  const translationLanguage = useThemeStore((state) => state.lyricsTranslationLanguage);
  const romanizationVisible = useThemeStore((state) => state.lyricsRomanizationVisible);
  const cjkCharSplit = useThemeStore(
    (state) => state.lyricCjkCharSplit && state.lyricFloatMode === 'word',
  );
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const interactionRef = useRef<HTMLDivElement | null>(null);
  const pressAnimationRef = useRef<Animation | null>(null);
  // 失活后的变暗和落回结束前仍为 true。
  const [retainKaraoke, setRetainKaraoke] = useState(isKaraokeActive);
  if (isKaraokeActive && !retainKaraoke) {
    setRetainKaraoke(true);
  }
  useEffect(() => {
    if (isKaraokeActive || !retainKaraoke) return;
    const timer = window.setTimeout(() => setRetainKaraoke(false), lineLiftReleaseMs);
    return () => window.clearTimeout(timer);
  }, [isKaraokeActive, retainKaraoke]);
  useEffect(() => () => pressAnimationRef.current?.cancel(), []);
  const currentMs = currentTime * 1000;
  const canSeek = line.start_time_ms !== null;
  const karaokeWords = useMemo(
    () => (cjkCharSplit ? splitCjkWordsByChar(line.words ?? [], lineEndMs) : (line.words ?? [])),
    [cjkCharSplit, line.words, lineEndMs],
  );
  const hasWordRomanization = karaokeWords.some((word) => word.romanization?.trim());
  const showWordRomanization = romanizationVisible && hasWordRomanization;
  const shouldRenderKaraoke =
    karaokeWords.length > 0 && (animatedMotion || isKaraokeActive || retainKaraoke);
  // Neighbours keep KaraokeText so the next line can fade in. A released row keeps it until its
  // fade-out ends: after overlapping lines, focus can jump past the neighbours in one step.
  const staticKaraoke =
    staticInactiveKaraoke && !isActive && !isKaraokeActive && !isSeekExiting && !retainKaraoke;
  // 背景和声的出现：性能模式等下方各行大致让开；动画模式跟主行同时起步，下一行随后被推开。
  const backgroundEnter = animatedMotion
    ? `${backgroundSpringIn} var(--lyrics-row-delay, 0s)`
    : `500ms ${lineChangeEasing} ${interludeShiftDurationMs * 0.3}ms`;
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
  // 背景和声：主行 70% 字号。
  const mainTextClass = isBackground
    ? 'text-[length:var(--np-background-lyric-font-size,clamp(1.24rem,3.32vmin,2.3rem))]'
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
  // 和声只由外层放大，不再叠加这一层。
  const targetScale = isActive || isBackground ? 1 : 0.98;
  const rowTransformOrigin = isDuetRow ? 'right center' : 'left center';
  const MainLyricsText = hasWordRomanization ? KaraokeWordReflow : 'span';
  const content = (
    <div
      data-animated-lyrics-scale={
        animatedMotion ? (isActive ? 'active' : retainKaraoke ? 'released' : '') : undefined
      }
      className="lyrics-line-scale-layer"
      style={
        animatedMotion
          ? {
              transformOrigin: rowTransformOrigin,
            }
          : {
              // 背景人声退出时由外层整体淡出。
              opacity: isBackground ? undefined : rowOpacity,
              transform: 'scale(' + targetScale + ')',
              transformOrigin: isDuetRow ? 'right bottom' : 'left bottom',
              transition:
                (isActive
                  ? `transform 500ms ${lineChangeEasing} 150ms, `
                  : `transform 350ms ${lineChangeEasing} 50ms, `) +
                (rowOpacity === 1 ? lineFadeIn : lineFadeOut),
            }
      }
    >
      <MainLyricsText
        {...(hasWordRomanization ? { romanizationVisible: showWordRomanization } : {})}
        className={clsx('block font-bold leading-[1.22] relative', mainTextClass)}
        style={
          karaokeWords.length > 0
            ? animatedMotion
              ? undefined
              : {
                  whiteSpace: 'pre-wrap',
                  fontKerning: 'none',
                  fontVariantLigatures: 'none',
                }
            : isBackground
              ? { color: `rgba(255,255,255,${lyricAlpha.backgroundSung})` }
              : {
                  color: 'white',
                  opacity: isActive ? lyricAlpha.sung : lyricAlpha.resting,
                  transition: isActive ? lineFadeIn : lineFadeOut,
                }
        }
      >
        {!animatedMotion && karaokeWords.length > 0 ? (
          <>
            {/* 激活时与逐字层交替淡入；失活后由逐字层变暗、落回，再交替换回静态文字。 */}
            <span
              className="performance-lyrics-rest"
              data-hidden={isKaraokeActive ? '' : undefined}
              style={
                {
                  '--rest-alpha': lyricAlpha.resting,
                  transition: isKaraokeActive
                    ? '--rest-shown var(--lyric-fade-in)'
                    : shouldRenderKaraoke
                      ? `--rest-shown ${restReturn}`
                      : 'none',
                } as CSSProperties
              }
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
                className="performance-lyrics-sung"
                style={{
                  position: 'absolute',
                  inset: 0,
                  ...(isKaraokeActive
                    ? { transition: lineFadeIn }
                    : {
                        opacity: 0,
                        mixBlendMode: 'plus-lighter',
                        transition: `opacity ${restReturn}`,
                      }),
                }}
              >
                <KaraokeText
                  isPerformance
                  words={karaokeWords}
                  hasWordRomanization={hasWordRomanization}
                  showWordRomanization={showWordRomanization}
                  lineEndMs={lineEndMs}
                  nextLineStartMs={nextLineStartMs}
                  enableTightHandoffTailCompression
                  currentMs={currentMs}
                  preciseMsRef={preciseMsRef}
                  isPlaying={isPlaying}
                  playbackSyncKey={playbackSyncKey}
                  isActive={isKaraokeActive}
                  isFocused={isActive}
                  glowDisabled={isBackground}
                />
              </span>
            )}
          </>
        ) : shouldRenderKaraoke && staticKaraoke ? (
          // KaraokeText's resting (dim) colour, without its per-character layers.
          <span
            style={{
              display: 'block',
              color: `rgba(255,255,255,${lyricAlpha.resting})`,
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
          />
        ) : (
          line.text
        )}
      </MainLyricsText>
      {(
        [
          ['translation', lineTranslation(line, translationLanguage, i18n.language)],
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
                // Match the unfilled brightness of the lyrics next to it.
                style={{ color: `rgba(255,255,255,${lyricAlpha.resting})` }}
                className={clsx(
                  'block font-medium',
                  kind === 'romanization'
                    ? clsx(
                        'leading-normal',
                        isBackground
                          ? 'text-(length:--np-background-annotation-font-size,clamp(0.62rem,1.66vmin,1.15rem))'
                          : 'text-(length:--np-annotation-font-size,clamp(0.88rem,2.365vmin,1.63rem))',
                      )
                    : clsx('leading-[1.34] mt-1', translationTextClass),
                )}
              >
                {text}
              </span>
            </LyricsAnnotation>
          ),
      )}
    </div>
  );

  // 背景和声只在主句激活时显示：独立层整行放大淡入、缩小淡出，
  // 不与 animator 的 scale 层（data-animated-lyrics-scale）冲突；对唱行贴右侧放大。
  const renderedContent = isBackground ? (
    <div
      className={clsx(
        'lyrics-bg-scale-layer',
        animatedMotion
          ? isDuetRow
            ? 'origin-right'
            : 'origin-left'
          : isDuetRow
            ? 'origin-bottom-right'
            : 'origin-bottom-left',
      )}
      style={{
        willChange: 'transform',
        opacity: isActive ? 1 : 0,
        transform: `scale(${isActive ? 1 : 0.9})`,
        transition: isActive
          ? `opacity ${backgroundEnter}, transform ${backgroundEnter}`
          : `opacity ${backgroundSpringOut}, transform ${backgroundSpringOut}`,
      }}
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
        // 选中视野外的行时浏览器会自行滚动歌词，因此不参与 Tab。
        tabIndex={-1}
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
      tabIndex={-1}
      onPointerDown={() => pressAnimationRef.current?.cancel()}
      onClick={handleClick}
      disabled={!canSeek}
      style={{
        ...renderingIsolationStyle,
        transform: 'translateY(' + interludeShift + 'px)',
        transition: `transform ${interludeShiftDurationMs}ms ${lineChangeEasing} ${interludeShiftDelayMs}ms`,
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
  prev.isKaraokeActive === next.isKaraokeActive &&
  prev.isSeekExiting === next.isSeekExiting &&
  ((prev.animatedMotion && next.animatedMotion) || prev.interludeShift === next.interludeShift) &&
  prev.interludeShiftDurationMs === next.interludeShiftDurationMs &&
  prev.interludeShiftDelayMs === next.interludeShiftDelayMs &&
  prev.rowOpacity === next.rowOpacity &&
  prev.lineEndMs === next.lineEndMs &&
  prev.nextLineStartMs === next.nextLineStartMs &&
  prev.enableTightHandoffTailCompression === next.enableTightHandoffTailCompression &&
  prev.preciseMsRef === next.preciseMsRef &&
  prev.isPlaying === next.isPlaying &&
  prev.playbackSyncKey === next.playbackSyncKey &&
  prev.onSeek === next.onSeek &&
  prev.animatedMotion === next.animatedMotion &&
  prev.variant === next.variant &&
  prev.isBackground === next.isBackground &&
  prev.hasDuetLine === next.hasDuetLine &&
  prev.staticInactiveKaraoke === next.staticInactiveKaraoke;

export default memo(LyricsLineItem, areLyricsLineItemPropsEqual);
