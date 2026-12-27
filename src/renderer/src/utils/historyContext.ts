import type { HistoryContextType } from '@shared/local-api';
import type { MusicProvider } from '@shared/music-catalog';
import i18n from '@/i18n/index';
import { sourceTitle, type Recommendation } from '@/utils/recommendation';

export interface StationArtwork {
  art: number;
  portraits?: string[];
  mode?: 'personal' | 'discovery' | 'artist';
  /** Normalized name of the artist an artist station is built around. */
  artist?: string;
}

export type RadioSession = {
  sessionId: string;
  disabled?: boolean;
  loading?: boolean;
  /** The original message; describeError turns it into the text to show. */
  error?: string;
  retryAfter?: number;
} & (
  | { provider: MusicProvider; accountId: string; stationId: string }
  | {
      provider: 'personal';
      mode: NonNullable<StationArtwork['mode']>;
      seedCount: number;
      artist?: string;
    }
);

/** Where a queue was started; also drives "go to source" navigation in the queue panel. */
export interface QueueContext {
  type: string;
  name: string;
  /** Identifies a generated collection, whose name depends on the interface text. */
  recommendation?: Recommendation;
  id?: string;
  cover?: string;
  /** Set when the queue was started from a search result, linking plays to that interaction. */
  searchInteractionId?: number | null;
  radio?: RadioSession;
  station?: StationArtwork;
}

/** Queues are saved with their name, so names of app pages follow the current language here. */
export function queueSourceTitle({ type, id, name, recommendation }: QueueContext): string {
  if (type === 'library') return i18n.t('common.library');
  if (id === 'favorites' || id === 'playlist:favorites') return i18n.t('common.favoriteSongs');
  return sourceTitle(recommendation, name) || i18n.t('common.playlist');
}

export function stationContext(
  source: Pick<QueueContext, 'name' | 'recommendation'>,
  station: StationArtwork,
  seedCount: number,
  id?: string,
): QueueContext {
  return {
    ...source,
    type: 'recommendation',
    id,
    station,
    radio: station.mode
      ? {
          sessionId: crypto.randomUUID(),
          provider: 'personal',
          mode: station.mode,
          seedCount,
          artist: station.artist,
        }
      : undefined,
  };
}

const kinds: Record<string, HistoryContextType> = {
  library: 'library',
  album_detail: 'album',
  artist_detail: 'artist',
  playlist_detail: 'playlist',
  online_album: 'album',
  online_artist: 'artist',
  online_playlist: 'playlist',
  search: 'search',
  'online-music': 'search',
  home: 'recent',
  recommendation: 'recent',
};

/** Maps the app's queue context onto the listening-history vocabulary. */
export function historyContext(context: QueueContext | null | undefined): {
  context_type: HistoryContextType | null;
  context_ref: string | null;
} {
  const type = context ? kinds[context.type] : undefined;
  if (!context || !type) return { context_type: null, context_ref: null };
  if (context.type === 'recommendation') {
    // Reopened stations have a session but no new home decision.
    const radio = context.radio;
    const ref = context.id
      ? `recommendation:${context.id}`
      : radio?.provider === 'personal'
        ? `radio:${radio.sessionId}`
        : null;
    return { context_type: type, context_ref: ref };
  }
  if (type === 'search')
    return {
      context_type: type,
      context_ref: context.searchInteractionId ? `search:${context.searchInteractionId}` : null,
    };
  if (type === 'library' || type === 'recent') return { context_type: type, context_ref: null };
  const key = context.id ?? context.name;
  if (context.type.startsWith('online_')) {
    // Online IDs arrive as "provider/id".
    const [provider, id] = key.split('/');
    return { context_type: type, context_ref: `${provider}:${type}:${id}` };
  }
  return { context_type: type, context_ref: `${type}:${key}` };
}
