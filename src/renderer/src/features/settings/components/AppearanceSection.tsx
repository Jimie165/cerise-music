import { useThemeStore } from '@/store/useThemeStore';
import { AnimatePresence, motion } from 'framer-motion';

import { useTheme } from '@/hooks/useTheme';
import {
  SettingsGroup,
  SettingsPopup,
  SettingsRow,
  SettingsSegmented,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';

export default function AppearanceSection() {
  const {
    theme,
    setTheme,
    playerEffectMode,
    setPlayerEffectMode,
    lyricFloatMode,
    setLyricFloatMode,
    lyricFloatAmplitude,
    setLyricFloatAmplitude,
    reactiveBackgroundEnabled,
    setReactiveBackgroundEnabled,
    lyricLineBlendEnabled,
    setLyricLineBlendEnabled,
    artworkBackgroundEnabled,
    setArtworkBackgroundEnabled,
    moreTransitionsEnabled,
    setMoreTransitionsEnabled,
  } = useTheme();

  const lyricsScrollbarEnabled = useThemeStore((state) => state.lyricsScrollbarEnabled);
  const setLyricsScrollbarEnabled = useThemeStore((state) => state.setLyricsScrollbarEnabled);

  const lyricKerningEnabled = useThemeStore((state) => state.lyricKerningEnabled);
  const setLyricKerningEnabled = useThemeStore((state) => state.setLyricKerningEnabled);

  const lyricCjkCharSplit = useThemeStore((state) => state.lyricCjkCharSplit);
  const setLyricCjkCharSplit = useThemeStore((state) => state.setLyricCjkCharSplit);

  const gpuLyricsEnabled = useThemeStore((state) => state.gpuLyricsEnabled);
  const setGpuLyricsEnabled = useThemeStore((state) => state.setGpuLyricsEnabled);

  const videoCoversEnabled = useThemeStore((state) => state.videoCoversEnabled);
  const setVideoCoversEnabled = useThemeStore((state) => state.setVideoCoversEnabled);

  const backgroundPlaybackSync = useThemeStore((state) => state.backgroundPlaybackSync);
  const setBackgroundPlaybackSync = useThemeStore((state) => state.setBackgroundPlaybackSync);

  return (
    <>
      <SettingsGroup title="应用外观">
        <SettingsRow label="主题模式">
          <SettingsSegmented
            label="主题模式"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
              { value: 'system', label: '自动' },
            ]}
          />
        </SettingsRow>

        <SettingsRow
          label="页面背景跟随封面"
          description="根据专辑封面或播放列表第一首歌曲的封面颜色，自动调整详情页背景"
        >
          <SettingsSwitch
            label="页面背景跟随封面"
            checked={artworkBackgroundEnabled}
            onChange={setArtworkBackgroundEnabled}
          />
        </SettingsRow>
        <SettingsRow label="显示动态封面">
          <SettingsSwitch
            label="显示动态封面"
            checked={videoCoversEnabled}
            onChange={setVideoCoversEnabled}
          />
        </SettingsRow>
        <SettingsRow label="更多的过渡动画">
          <SettingsSwitch
            label="更多的过渡动画"
            checked={moreTransitionsEnabled}
            onChange={setMoreTransitionsEnabled}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="播放页">
        <SettingsRow
          label="后台保持播放页同步"
          description="最小化时持续更新歌词和进度，会增加后台资源占用"
        >
          <SettingsSwitch
            label="后台保持播放页同步"
            checked={backgroundPlaybackSync}
            onChange={setBackgroundPlaybackSync}
          />
        </SettingsRow>
        {/* Player Effect Selection */}
        <SettingsRow label="播放页效果">
          <SettingsPopup
            label="播放页效果"
            value={playerEffectMode}
            onChange={setPlayerEffectMode}
            options={[
              { value: 'performance', label: '性能优先' },
              { value: 'animation', label: '动画优先' },
            ]}
          />
        </SettingsRow>
        <AnimatePresence initial={false}>
          {playerEffectMode === 'animation' && (
            <motion.div
              key="reactive-background"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              className="overflow-hidden"
            >
              <SettingsRow label="音乐律动背景" description="背景会随低频和鼓点轻微律动">
                <SettingsSwitch
                  label="音乐律动背景"
                  checked={reactiveBackgroundEnabled}
                  onChange={setReactiveBackgroundEnabled}
                />
              </SettingsRow>
              <SettingsRow
                label="歌词渲染优化"
                description="用 WebGL 绘制非当前歌词行，提升歌词动画性能"
              >
                <SettingsSwitch
                  label="歌词渲染优化"
                  checked={gpuLyricsEnabled}
                  onChange={setGpuLyricsEnabled}
                />
              </SettingsRow>
            </motion.div>
          )}
        </AnimatePresence>
        <SettingsRow label="歌词上浮幅度">
          <SettingsPopup
            label="歌词上浮幅度"
            value={lyricFloatAmplitude}
            onChange={setLyricFloatAmplitude}
            options={[
              { value: 'low', label: '低' },
              { value: 'medium', label: '中' },
              { value: 'high', label: '高' },
            ]}
          />
        </SettingsRow>
        <SettingsRow label="歌词上浮方式">
          <SettingsPopup
            label="歌词上浮方式"
            value={lyricFloatMode}
            onChange={setLyricFloatMode}
            options={[
              { value: 'word', label: '逐词组上浮' },
              { value: 'character', label: '逐字符上浮' },
            ]}
          />
        </SettingsRow>
        <AnimatePresence initial={false}>
          {lyricFloatMode === 'word' && (
            <motion.div
              key="cjk-char-split"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              className="overflow-hidden"
            >
              <SettingsRow
                label="CJK 歌词逐字拆分"
                description="多字音节按单字依次上浮，并按每个字分到的时长判断长音强调"
              >
                <SettingsSwitch
                  label="CJK 歌词逐字拆分"
                  checked={lyricCjkCharSplit}
                  onChange={setLyricCjkCharSplit}
                />
              </SettingsRow>
            </motion.div>
          )}
        </AnimatePresence>
        <SettingsRow
          label="歌词字距优化"
          description="优化逐字歌词中的字母间距，使文字排列更加自然"
        >
          <SettingsSwitch
            label="歌词字距优化"
            checked={lyricKerningEnabled}
            onChange={setLyricKerningEnabled}
          />
        </SettingsRow>
        <SettingsRow label="显示歌词滚动条">
          <SettingsSwitch
            label="显示歌词滚动条"
            checked={lyricsScrollbarEnabled}
            onChange={setLyricsScrollbarEnabled}
          />
        </SettingsRow>
        <SettingsRow label="歌词背景混合" description="让歌词与背后的画面以增亮方式混合">
          <SettingsSwitch
            label="歌词背景混合"
            checked={lyricLineBlendEnabled}
            onChange={setLyricLineBlendEnabled}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
