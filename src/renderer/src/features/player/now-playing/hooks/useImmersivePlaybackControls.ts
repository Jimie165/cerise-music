import { usePlayerStore } from '@/store/usePlayerStore';

interface UseImmersivePlaybackControlsArgs {
  setPlaybackTime: (time: number) => void;
  seek: (time: number) => Promise<number>;
  setVolume: (volume: number) => Promise<void>;
  onNarrowActivity: () => void;
}

export function useImmersivePlaybackControls({
  setVolume,
  setPlaybackTime,
  seek,
  onNarrowActivity,
}: UseImmersivePlaybackControlsArgs) {
  const handleVolumeChange = (val: number) => {
    void setVolume(val);
  };

  const handleSeekStart = () => {
    onNarrowActivity();
    usePlayerStore.getState().setSeeking(true);
  };

  const handleSeekChange = (val: number) => {
    setPlaybackTime(val);
  };

  const handleSeekEnd = async () => {
    await seek(usePlayerStore.getState().currentTime);
  };

  return {
    handleSeekChange,
    handleSeekStart,
    handleSeekEnd,
    handleVolumeChange,
  };
}
