import { resetActivityCollection, flushActivities } from '@/services/activityService';
import { invokeLocal } from '@/services/localService';
import type { SongMetadata } from '@/types';

export interface ListenUpdate {
  media_path: string;
  recommendation_ref: string | null;
  listened_ms: number;
  duration_ms: number | null;
  end_reason: string | null;
  skipped: number;
}

export interface SongListeningStats {
  /** Plays that meet the counted-play rule (30 s, or half of a shorter song). */
  play_count: number;
  /** Every listen that reached the output, however short. */
  listen_count: number;
  listened_ms: number;
  skip_count: number;
  completed_count: number;
}

/** Start inclusive, end exclusive, in wall-clock milliseconds (see wallClock). */
export interface ListeningRange {
  from: number;
  to: number;
}

export interface ListeningHours {
  /** Wall-clock time of the first recorded listen; null while there is none. */
  first: number | null;
  /** Hours with listening, as wall-clock milliseconds divided by 3,600,000. */
  hours: { hour: number; listened_ms: number }[];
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
  setEnabled: async (enabled: boolean): Promise<void> => {
    resetActivityCollection();
    await invokeLocal('history.setEnabled', { enabled });
    resetActivityCollection();
    window.dispatchEvent(new Event('cerise:history-changed'));
  },
  clear: async (): Promise<void> => {
    resetActivityCollection();
    await invokeLocal('history.clear');
    resetActivityCollection();
    window.dispatchEvent(new Event('cerise:history-changed'));
  },
  export: async (): Promise<Record<string, unknown>> => {
    await flushActivities();
    return invokeLocal('history.export');
  },
  listeningHours: ({ from, to }: ListeningRange): Promise<ListeningHours> =>
    invokeLocal('history.listeningHours', { from, to }),
  /** Library songs listened to in the range, each carrying its aggregated stats. */
  songStats: ({
    from,
    to,
  }: ListeningRange): Promise<(SongMetadata & { stats: SongListeningStats })[]> =>
    invokeLocal('history.songStats', { from, to }),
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
