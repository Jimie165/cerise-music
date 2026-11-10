import { playbackActions } from '@/hooks/playback/playbackActions';

export type { PlayOptions } from '@/hooks/playback/playbackActions';

export const usePlaybackActions = (): typeof playbackActions => playbackActions;
