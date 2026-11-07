import clsx from 'clsx';
import { useId, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, MenuButton, MenuItems } from '@headlessui/react';
import type { LyricsDocument } from '@/types';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import { MenuEntries, MenuSurface } from '@/components/common/MenuSurface';
import NowPlayingToggleIcon, {
  NowPlayingPanelGlyph,
} from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { useThemeStore } from '@/store/useThemeStore';
import type { GlassTone } from '@/utils/liquidGlass';

interface NowPlayingPanelTogglesProps {
  className?: string;
  isLyricsOpen: boolean;
  isQueueOpen: boolean;
  hasLyrics: boolean;
  lyricsDocument: LyricsDocument | null;
  onToggleLyrics: () => void;
  onToggleQueue: () => void;
}

// --np-toggle 为单个圆形按钮直径，胶囊、菜单、间距和外边距都按它等比计算。
const toggleSizeStyle = { '--np-toggle': 'clamp(2rem,2.45vw,2.5rem)' } as CSSProperties;
// 玻璃下的背景整体提亮约 9%，不压暗也不增饱和。
const nowPlayingGlassTone: GlassTone = { contrast: 1, brightness: 0.09, saturation: 1, blur: 1.5 };
const CHARACTER_BUBBLE_PATH =
  'M19.11 58.15Q17.96 58.15 17.33 57.4Q16.7 56.64 16.7 55.37L16.7 48.53L15.21 48.53Q11.61 48.53 9.11 47.22Q6.6 45.91 5.3 43.4Q4 40.9 4 37.34L4 17.06Q4 13.5 5.3 11Q6.6 8.49 9.11 7.17Q11.61 5.85 15.21 5.85L48.79 5.85Q52.39 5.85 54.89 7.17Q57.4 8.49 58.7 11Q60 13.5 60 17.06L60 37.34Q60 40.88 58.7 43.38Q57.4 45.89 54.89 47.21Q52.39 48.53 48.79 48.53L31.21 48.53L22.25 56.42Q21.28 57.28 20.6 57.71Q19.92 58.15 19.11 58.15ZM19.98 54.16L28.35 46.1Q29.01 45.43 29.6 45.22Q30.2 45.01 31.14 45.01L48.77 45.01Q51.31 45.01 53.02 44.12Q54.73 43.22 55.61 41.5Q56.48 39.78 56.48 37.3L56.48 17.08Q56.48 14.6 55.61 12.88Q54.73 11.16 53.02 10.26Q51.31 9.37 48.77 9.37L15.23 9.37Q12.67 9.37 10.96 10.26Q9.25 11.16 8.38 12.88Q7.52 14.6 7.52 17.08L7.52 37.3Q7.52 39.78 8.38 41.5Q9.25 43.22 10.96 44.12Q12.67 45.01 15.23 45.01L18.33 45.01Q19.23 45.01 19.61 45.39Q19.98 45.77 19.98 46.68ZM23.58 39.21Q22.83 39.21 22.38 38.79Q21.93 38.37 21.93 37.68Q21.93 37.26 22.17 36.56L29.54 16.78Q30.2 15.05 31.97 15.05Q33.8 15.05 34.44 16.78L41.81 36.56Q42.05 37.26 42.05 37.7Q42.05 38.35 41.6 38.78Q41.15 39.21 40.44 39.21Q39.19 39.21 38.71 37.79L36.68 32.01L27.3 32.01L25.27 37.79Q25.01 38.57 24.59 38.89Q24.18 39.21 23.58 39.21ZM28.21 29.33L35.77 29.33L32.11 18.95L31.87 18.95Z';

// 胶囊内坐标以按钮直径为 100：两侧留白 8.3、按钮直径 83.3、按钮间距 5。
const CAPSULE_WIDTH = 188.2;
const SEGMENT_RADIUS = 41.65;
const SEGMENT_CENTERS = [49.95, 138.25] as const;
const SEGMENT_ICONS = ['lyrics', 'queue'] as const;
const thumbTransition = { type: 'spring', stiffness: 420, damping: 34, mass: 0.9 } as const;
// 临界阻尼（damping = 2√stiffness）：翻译按钮出现时不超出回弹。
const translateTransition = { type: 'spring', stiffness: 380, damping: 39 } as const;

// 纯文本歌词不渲染译文，只有逐行/逐字歌词需要翻译开关。
function hasDisplayableTranslation(lyricsDocument: LyricsDocument | null) {
  if (!lyricsDocument || lyricsDocument.timing_mode === 'none') return false;
  return lyricsDocument.lines.some(
    (line) => line.translation?.trim() || line.backgroundLine?.translation?.trim(),
  );
}

function TranslationMenuIcon({ slashed, className }: { slashed: boolean; className?: string }) {
  const maskId = useId();
  return (
    <svg
      viewBox="0 0 64 64"
      fill="currentColor"
      aria-hidden="true"
      className={clsx('size-[1em] shrink-0', className)}
    >
      {!slashed ? (
        <path d={CHARACTER_BUBBLE_PATH} />
      ) : (
        <>
          <mask id={maskId}>
            <rect width="64" height="64" fill="white" />
            <path d="M8 6L58 56" stroke="black" strokeWidth="10" strokeLinecap="round" />
          </mask>
          <path d={CHARACTER_BUBBLE_PATH} mask={`url(#${maskId})`} />
          <path d="M8 6L58 56" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

function ShowTranslationIcon({ className }: { className?: string }) {
  return <TranslationMenuIcon slashed={false} className={className} />;
}

function HideTranslationIcon({ className }: { className?: string }) {
  return <TranslationMenuIcon slashed className={className} />;
}

/** 选中圆在歌词和队列之间滑动：圆覆盖处镂空图标，其余位置显示白色图标。 */
function CapsuleArtwork({
  selectedIndex,
  lyricsDisabled,
}: {
  selectedIndex: 0 | 1 | null;
  lyricsDisabled: boolean;
}) {
  const thumbMaskId = useId();
  const glyphMaskId = useId();
  // 关闭面板时选中圆在原位置淡出，而不是滑回默认位置。
  const [thumbIndex, setThumbIndex] = useState<0 | 1>(selectedIndex ?? 0);
  if (selectedIndex !== null && selectedIndex !== thumbIndex) setThumbIndex(selectedIndex);
  const selected = selectedIndex !== null;
  // 两个遮罩各有一个选中圆，参数与弹簧一致，保证同步运动。
  const thumbProps = {
    cy: 50,
    initial: false,
    animate: {
      cx: SEGMENT_CENTERS[thumbIndex],
      r: selected ? SEGMENT_RADIUS : SEGMENT_RADIUS * 0.6,
      opacity: selected ? 1 : 0,
    },
    transition: thumbTransition,
  } as const;

  return (
    <svg
      viewBox={`0 0 ${CAPSULE_WIDTH} 100`}
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
      aria-hidden="true"
    >
      <mask
        id={thumbMaskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width={CAPSULE_WIDTH}
        height="100"
      >
        <motion.circle fill="white" {...thumbProps} />
        <g fill="black">
          {SEGMENT_ICONS.map((icon, index) => (
            <NowPlayingPanelGlyph
              key={icon}
              icon={icon}
              cutout
              cx={SEGMENT_CENTERS[index]}
              cy={50}
              diameter={SEGMENT_RADIUS * 2}
            />
          ))}
        </g>
      </mask>
      <mask
        id={glyphMaskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width={CAPSULE_WIDTH}
        height="100"
      >
        <rect width={CAPSULE_WIDTH} height="100" fill="white" />
        <motion.circle fill="black" {...thumbProps} />
      </mask>
      <g mask={`url(#${glyphMaskId})`} fill="white" fillOpacity={0.9}>
        {SEGMENT_ICONS.map((icon, index) => (
          <g key={icon} opacity={index === 0 && lyricsDisabled ? 0.45 : 1}>
            <NowPlayingPanelGlyph
              icon={icon}
              cx={SEGMENT_CENTERS[index]}
              cy={50}
              diameter={SEGMENT_RADIUS * 2}
            />
          </g>
        ))}
      </g>
      <rect
        width={CAPSULE_WIDTH}
        height="100"
        fill="white"
        fillOpacity={0.75}
        mask={`url(#${thumbMaskId})`}
      />
    </svg>
  );
}

export default function NowPlayingPanelToggles({
  className,
  isLyricsOpen,
  isQueueOpen,
  hasLyrics,
  lyricsDocument,
  onToggleLyrics,
  onToggleQueue,
}: NowPlayingPanelTogglesProps) {
  const translationVisible = useThemeStore((state) => state.lyricsTranslationVisible);
  const setTranslationVisible = useThemeStore((state) => state.setLyricsTranslationVisible);
  const showTranslationToggle = isLyricsOpen && hasDisplayableTranslation(lyricsDocument);
  const lyricsDisabled = !hasLyrics;
  const segmentButtonClass =
    'relative flex size-[calc(var(--np-toggle)*0.833)] items-center justify-center rounded-full transition-colors';

  return (
    <Menu as="div" style={toggleSizeStyle} className={clsx('flex items-center', className)}>
      {({ close }) => (
        <>
          {/* 只动画宽度和缩放：透明度过渡会让按钮玻璃的 backdrop-filter 暂时失效。 */}
          <AnimatePresence initial={false}>
            {showTranslationToggle && (
              <motion.div
                key="translate"
                className="flex shrink-0 items-center justify-start"
                initial={{ width: 0 }}
                animate={{ width: 'auto' }}
                exit={{ width: 0 }}
                transition={translateTransition}
              >
                <motion.div
                  className="shrink-0"
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  exit={{ scale: 0 }}
                  transition={translateTransition}
                >
                  <MenuButton
                    aria-label="翻译"
                    className="group/toggle relative isolate flex size-(--np-toggle) items-center justify-center rounded-full text-white"
                  >
                    <LiquidGlassSurface tone={nowPlayingGlassTone} visible={!translationVisible} />
                    <NowPlayingToggleIcon selected={translationVisible} icon="translate" />
                  </MenuButton>
                </motion.div>
                <div className="w-[calc(var(--np-toggle)*0.22)] shrink-0" />
              </motion.div>
            )}
          </AnimatePresence>
          {showTranslationToggle && (
            <MenuItems
              as={MenuSurface}
              modal={false}
              transition
              className="menu-dropdown absolute! inset-x-0 bottom-full w-auto! origin-bottom-right whitespace-nowrap data-closed:scale-95 mb-[calc(var(--np-toggle)*0.13)] p-[calc(var(--np-toggle)*0.155)]! text-[calc(var(--np-toggle)*0.35)]! [&_button]:h-[calc(var(--np-toggle)*0.82)] [&_button]:py-0! [&_button]:px-[calc(var(--np-toggle)*0.3)]! [&_button>div]:gap-[calc(var(--np-toggle)*0.245)]! [&_svg]:size-[calc(var(--np-toggle)*0.53)]!"
            >
              <MenuEntries
                headless
                onClose={close}
                groups={[
                  [
                    {
                      id: 'translation',
                      label: translationVisible ? '隐藏翻译' : '显示翻译',
                      icon: translationVisible ? HideTranslationIcon : ShowTranslationIcon,
                      onClick: () => setTranslationVisible(!translationVisible),
                    },
                  ],
                ]}
              />
            </MenuItems>
          )}
          <div className="relative isolate flex h-(--np-toggle) shrink-0 items-center gap-[calc(var(--np-toggle)*0.05)] rounded-full px-[calc(var(--np-toggle)*0.083)]">
            <LiquidGlassSurface tone={nowPlayingGlassTone} />
            <CapsuleArtwork
              selectedIndex={isLyricsOpen ? 0 : isQueueOpen ? 1 : null}
              lyricsDisabled={lyricsDisabled}
            />
            <button
              type="button"
              aria-label="歌词"
              aria-pressed={isLyricsOpen}
              aria-disabled={lyricsDisabled}
              onClick={() => {
                if (!lyricsDisabled) onToggleLyrics();
              }}
              className={clsx(
                segmentButtonClass,
                lyricsDisabled ? 'cursor-not-allowed' : !isLyricsOpen && 'hover:bg-white/10',
              )}
            />
            <button
              type="button"
              aria-label="播放队列"
              aria-pressed={isQueueOpen}
              onClick={onToggleQueue}
              className={clsx(segmentButtonClass, !isQueueOpen && 'hover:bg-white/10')}
            />
          </div>
        </>
      )}
    </Menu>
  );
}
