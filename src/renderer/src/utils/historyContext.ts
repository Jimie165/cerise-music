import type { HistoryContextType } from '@shared/local-api';
import type { MusicProvider } from '@shared/music-catalog';

export interface RadioSession {
  sessionId: string;
  provider: MusicProvider;
  accountId: string;
  stationId: string;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
  retryAfter?: number;
}

/** Where a queue was started; also drives "go to source" navigation in the queue panel. */
export interface QueueContext {
  type: string;
  name: string;
  id?: string;
  /** Set when the queue was started from a search result, linking plays to that interaction. */
  searchInteractionId?: number | null;
  radio?: RadioSession;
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
};

/** Maps the app's queue context onto the listening-history vocabulary. */
export function historyContext(context: QueueContext | null | undefined): {
  context_type: HistoryContextType | null;
  context_ref: string | null;
} {
  const type = context ? kinds[context.type] : undefined;
  if (!context || !type) return { context_type: null, context_ref: null };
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
