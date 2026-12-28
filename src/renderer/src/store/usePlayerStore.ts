import type { AutoMixMode } from '@shared/automix';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  LyricsDocument,
  MediaKind,
  PlaybackSnapshot,
  RepeatMode,
  SongMetadata,
} from '@/types/index';
import { audioService } from '@/services/audioService';

interface PlayerState {
  isPlaying: boolean;
  volume: number;
  volumeBalanceEnabled: boolean;
  setVolumeBalanceEnabled: (enabled: boolean) => void;
  crossfadeEnabled: boolean;
  autoMixEnabled: boolean;
  autoMixMode: AutoMixMode;
  setAutoMixMode: (mode: AutoMixMode) => void;
  setAutoMixEnabled: (enabled: boolean) => void;
  playbackRate: number;
  mixing: boolean;
  crossfadeSeconds: number;
  setCrossfadeEnabled: (enabled: boolean) => void;
  setCrossfadeSeconds: (seconds: number) => void;
  metadata: SongMetadata | null;
  isAudioLoaded: boolean;
  audioLoadingCount: number;
  audioBuffering: boolean;
  audioRetryPosition: number | null;
  pendingAudioSeek: number | null;
  audioSeekInFlight: boolean;
  currentTime: number;
  isSeeking: boolean;
  playbackPath: string | null;
  playbackRevision: number;
  playbackSessionId: number;
  audioQuality: string | null;
  surroundChannels: number;
  virtualSurround: boolean;
  pendingQueuePlayback: { song: SongMetadata; index: number; sessionId: number } | null;
  mediaKind: MediaKind;

  isShuffling: boolean;
  repeatMode: RepeatMode;
  skipUnavailableAudio: boolean;
  setSkipUnavailableAudio: (enabled: boolean) => void;

  setVolume: (volume: number) => void;
  setMetadata: (metadata: SongMetadata | null) => void;
  setPlaybackTime: (time: number) => void;
  setPlaybackSnapshot: (snapshot: PlaybackSnapshot, metadata?: SongMetadata) => void;
  setMediaKind: (kind: MediaKind) => void;
  setSeeking: (seeking: boolean) => void;
  resetPlaybackClock: (path?: string | null) => void;

  setShuffleState: (state: boolean) => void;
  setRepeatState: (mode: RepeatMode) => void;

  toggleShuffle: () => void;
  toggleRepeat: () => void;

  restartTrigger: number;
  restartSong: () => void;

  isQueueOpen: boolean;
  toggleQueue: () => void;

  isLyricsOpen: boolean;
  toggleLyrics: () => void;
  lyricsStatus: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  lyricsDocument: LyricsDocument | null;
  lyricsRequestId: number;
  lyricsPath: string | null;
  autoLyricsSearchPath: string | null;
  setAutoLyricsSearchPath: (path: string | null) => void;
  requestLyricsForPath: (path?: string) => Promise<void>;
  reloadLyricsForPath: (path: string) => Promise<void>;
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      isPlaying: false,
      volume: 70,
      crossfadeEnabled: false,
      volumeBalanceEnabled: false,
      setVolumeBalanceEnabled: (volumeBalanceEnabled) => {
        set({ volumeBalanceEnabled });
        void audioService.setVolumeBalance(volumeBalanceEnabled).catch(console.error);
      },
      autoMixEnabled: false,
      autoMixMode: 'standard',
      setAutoMixMode: (autoMixMode) => set({ autoMixMode }),
      // 自动混音与交叉渐入渐出互斥：打开一个即关闭另一个。
      setAutoMixEnabled: (autoMixEnabled) =>
        set(autoMixEnabled ? { autoMixEnabled, crossfadeEnabled: false } : { autoMixEnabled }),
      playbackRate: 1,
      mixing: false,
      crossfadeSeconds: 5,
      setCrossfadeEnabled: (crossfadeEnabled) =>
        set(crossfadeEnabled ? { crossfadeEnabled, autoMixEnabled: false } : { crossfadeEnabled }),
      setCrossfadeSeconds: (seconds) =>
        set({ crossfadeSeconds: Math.min(12, Math.max(1, Math.round(seconds))) }),
      metadata: null,
      isAudioLoaded: false,
      audioLoadingCount: 0,
      audioBuffering: false,
      audioRetryPosition: null,
      pendingAudioSeek: null,
      audioSeekInFlight: false,
      currentTime: 0,
      isSeeking: false,
      playbackPath: null,
      playbackRevision: 0,
      playbackSessionId: 0,
      audioQuality: null,
      surroundChannels: 0,
      virtualSurround: false,
      pendingQueuePlayback: null,
      mediaKind: null,
      isShuffling: false,
      repeatMode: 'off',
      skipUnavailableAudio: true,
      setSkipUnavailableAudio: (skipUnavailableAudio) => set({ skipUnavailableAudio }),
      isQueueOpen: false,
      isLyricsOpen: false,
      lyricsStatus: 'idle',
      lyricsDocument: null,
      lyricsRequestId: 0,
      lyricsPath: null,
      autoLyricsSearchPath: null,
      setAutoLyricsSearchPath: (autoLyricsSearchPath) => set({ autoLyricsSearchPath }),

      setMetadata: (metadata) => set({ metadata }),
      setPlaybackTime: (time) =>
        set((state) =>
          state.audioLoadingCount > 0 && !state.isSeeking
            ? state
            : {
                currentTime: Number.isFinite(time) ? Math.max(0, time) : 0,
              },
        ),
      setPlaybackSnapshot: (snapshot, metadata) =>
        set((state) => {
          if (state.audioLoadingCount > 0) return state;
          if (
            state.audioRetryPosition !== null &&
            snapshot.session_id === state.playbackSessionId
          ) {
            return state;
          }
          if (
            snapshot.session_id !== 0 &&
            state.playbackSessionId !== 0 &&
            snapshot.session_id < state.playbackSessionId
          ) {
            return state;
          }
          if (
            metadata
              ? snapshot.path !== metadata.path
              : state.metadata?.path && snapshot.path && snapshot.path !== state.metadata.path
          ) {
            return state;
          }

          return {
            // Metadata can be refreshed while this song is still loading.
            ...(metadata && state.metadata?.path !== metadata.path ? { metadata } : {}),
            isPlaying: snapshot.status === 'playing' && !snapshot.output_unavailable,
            isAudioLoaded: snapshot.status !== 'idle' && !snapshot.output_unavailable,
            currentTime: state.audioSeekInFlight
              ? state.currentTime
              : Number.isFinite(snapshot.position)
                ? Math.max(0, snapshot.position)
                : 0,
            isSeeking: metadata ? false : state.isSeeking,
            playbackPath: snapshot.path,
            mediaKind: snapshot.status === 'idle' ? null : 'audio',
            playbackRevision:
              snapshot.session_id !== 0 && snapshot.session_id !== state.playbackSessionId
                ? state.playbackRevision + 1
                : state.playbackRevision,
            playbackSessionId: snapshot.session_id,
            audioQuality: snapshot.quality ?? null,
            surroundChannels: snapshot.surround_channels ?? 0,
            virtualSurround: snapshot.virtual_surround ?? false,
            playbackRate: snapshot.playback_rate ?? 1,
            mixing: snapshot.mixing ?? false,
            audioBuffering: snapshot.buffering ?? false,
            audioRetryPosition: null,
          };
        }),
      setMediaKind: (mediaKind) => set({ mediaKind }),
      setSeeking: (isSeeking) => set({ isSeeking }),
      resetPlaybackClock: (path) =>
        set((state) => ({
          currentTime: 0,
          isSeeking: false,
          playbackPath: path ?? null,
          playbackRevision: state.playbackRevision + 1,
        })),
      setVolume: (volume) => set({ volume: Math.round(Math.max(0, Math.min(100, volume))) }),

      setShuffleState: (state) => set({ isShuffling: state }),
      setRepeatState: (mode) => set({ repeatMode: mode }),

      toggleShuffle: () => {
        const { isShuffling } = get();
        set({ isShuffling: !isShuffling });
      },

      toggleRepeat: () => {
        const { repeatMode } = get();

        switch (repeatMode) {
          case 'off':
            set({ repeatMode: 'all' });
            break;
          case 'all':
            set({ repeatMode: 'one' });
            break;
          case 'one':
            set({ repeatMode: 'off' });
            break;
        }
      },

      restartTrigger: 0,
      restartSong: () => set((state) => ({ restartTrigger: state.restartTrigger + 1 })),

      toggleQueue: () =>
        set((state) => {
          const next = !state.isQueueOpen;
          return { isQueueOpen: next, isLyricsOpen: next ? false : state.isLyricsOpen };
        }),

      toggleLyrics: () =>
        set((state) => {
          const next = !state.isLyricsOpen;
          return { isLyricsOpen: next, isQueueOpen: next ? false : state.isQueueOpen };
        }),

      requestLyricsForPath: async (path?: string) => {
        const { lyricsPath, lyricsStatus } = get();
        if (
          path &&
          path === lyricsPath &&
          (lyricsStatus === 'ready' || lyricsStatus === 'loading')
        ) {
          return;
        }

        const requestId = get().lyricsRequestId + 1;
        set({
          lyricsRequestId: requestId,
          lyricsPath: path ?? null,
          lyricsStatus: path ? 'loading' : 'empty',
          lyricsDocument: null,
        });

        if (!path) return;

        try {
          const document = await audioService.getLyrics(path);
          const currentState = get();
          if (currentState.lyricsRequestId !== requestId || currentState.metadata?.path !== path)
            return;

          if (!document.lines.length) {
            set({ lyricsStatus: 'empty', lyricsDocument: null });
            return;
          }

          set({ lyricsStatus: 'ready', lyricsDocument: document });
        } catch (error) {
          console.error('Failed to load lyrics', error);
          if (get().lyricsRequestId !== requestId) return;
          set({ lyricsStatus: 'error', lyricsDocument: null });
        }
      },

      reloadLyricsForPath: async (path: string) => {
        set({
          lyricsPath: null,
          lyricsStatus: 'idle',
          lyricsDocument: null,
        });
        await get().requestLyricsForPath(path);
      },
    }),
    {
      name: 'player-store',
      partialize: (state) => ({
        volume: state.volume,
        volumeBalanceEnabled: state.volumeBalanceEnabled,
        crossfadeEnabled: state.crossfadeEnabled,
        autoMixEnabled: state.autoMixEnabled,
        autoMixMode: state.autoMixMode,
        crossfadeSeconds: state.crossfadeSeconds,
        isShuffling: state.isShuffling,
        repeatMode: state.repeatMode,
        skipUnavailableAudio: state.skipUnavailableAudio,
      }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<typeof current> | undefined;
        return {
          ...current,
          ...saved,
          // Earlier versions could save both; AutoMix took precedence then too.
          crossfadeEnabled:
            (saved?.crossfadeEnabled ?? current.crossfadeEnabled) && !saved?.autoMixEnabled,
          isQueueOpen: false,
        };
      },
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error('Failed to restore player settings', error);
          return;
        }

        if (state) {
          state.setVolumeBalanceEnabled(state.volumeBalanceEnabled === true);
          const volume = Math.round(Math.max(0, Math.min(100, state.volume)));
          state.setVolume(volume);
          void audioService.setVolume(volume / 100).catch((restoreError) => {
            console.error('Failed to restore audio volume', restoreError);
          });
        }
      },
    },
  ),
);
