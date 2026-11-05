import { invokeLocal } from '@/services/localService';
import type { SongMetadata } from '@/types';

export interface SongListeningStats {
  /** Plays that meet the counted-play rule (30 s, or half of a shorter song). */
  play_count: number;
  /** Every listen that reached the output, however short. */
  listen_count: number;
  listened_ms: number;
  skip_count: number;
  completed_count: number;
  last_played_at: number;
}

export interface SearchInteraction {
  query: string;
  scope: 'local' | 'online';
  action: 'play' | 'open_detail';
  target_ref: string | null;
  position: number | null;
  result_count: number | null;
}

/** Listening history: behaviour records kept apart from library state such as favourites. */
export const historyService = {
  getSettings: (): Promise<{ enabled: boolean }> => invokeLocal('history.getSettings'),
  setEnabled: (enabled: boolean): Promise<void> => invokeLocal('history.setEnabled', { enabled }),
  clear: (): Promise<void> => invokeLocal('history.clear'),
  export: (): Promise<Record<string, unknown>> => invokeLocal('history.export'),
  /** Library songs with at least one listen, each carrying its aggregated stats. */
  songStats: (): Promise<(SongMetadata & { stats: SongListeningStats })[]> =>
    invokeLocal('history.songStats'),
  /** Paths of songs marked "suggest less"; online songs are identified as online://… */
  getDisliked: (): Promise<string[]> => invokeLocal('history.getDisliked'),
  clearDisliked: (): Promise<void> => invokeLocal('history.clearDisliked'),
  /** Songs marked "suggest less", most recently marked first. */
  dislikedSongs: (): Promise<SongMetadata[]> => invokeLocal('history.dislikedSongs'),
  setDisliked: (id: number, disliked: boolean): Promise<boolean> =>
    invokeLocal('history.setDisliked', { id, disliked }),
  recordQueue: (type: 'queue_add' | 'queue_remove', paths: string[]): Promise<void> =>
    invokeLocal('history.recordQueue', { type, paths }),
  /** Resolves to the interaction ID, or null while history recording is off. */
  recordSearch: (interaction: SearchInteraction): Promise<number | null> =>
    invokeLocal('history.recordSearch', { ...interaction }),
};
