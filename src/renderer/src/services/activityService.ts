import type { RecommendationDecision } from '@shared/history';
import { invokeLocal } from '@/services/localService';
export type ActivityType =
  | 'operation'
  | 'navigation'
  | 'visibility'
  | 'exposure'
  | 'search'
  | 'queue'
  | 'recommendation'
  | 'catalog';
const rendererRun = crypto.randomUUID();
let sequence = 0;
let latestSearch: { query: string; event_id: string; search_id: unknown } | null = null;
export const searchOrigin = (query: string) =>
  latestSearch?.query === query.trim() ? latestSearch : null;
interface ActivityEvent {
  event_id: string;
  type: ActivityType;
  data: Record<string, unknown>;
}
let generation = 0;
let pending: { event: ActivityEvent; bytes: number }[] = [];
let cachedSettings: { enabled: boolean; epoch: string } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<boolean> | null = null;
let pendingEpoch: string | null = null;
let retryDelay = 1000;
export function resetActivityCollection(): void {
  generation++;
  pending = [];
  cachedSettings = null;
  latestSearch = null;
  pendingEpoch = null;
  retryDelay = 1000;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}
function invalidInput(error: unknown): boolean {
  return (
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'INVALID_INPUT') ||
    /\bINVALID_INPUT\b/.test(error instanceof Error ? error.message : String(error))
  );
}
async function flushBatch(): Promise<boolean> {
  if (flushing) return flushing;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (!pending.length) return true;
  const capturedGeneration = generation;
  const write = async (): Promise<boolean> => {
    try {
      const settings =
        cachedSettings ??
        (await invokeLocal<{ enabled: boolean; epoch: string }>('history.getSettings'));
      if (capturedGeneration !== generation) return true;
      cachedSettings = settings;
      // A restarted process can replay UUIDs safely. A recording boundary in the same
      // process invalidates old events, even if it was changed outside this renderer.
      if (
        !settings.enabled ||
        (pendingEpoch !== null &&
          pendingEpoch !== settings.epoch &&
          pendingEpoch.split(':')[0] === settings.epoch.split(':')[0])
      ) {
        pending = [];
        pendingEpoch = null;
        return true;
      }
      pendingEpoch = settings.epoch;
      const batch: ActivityEvent[] = [];
      let bytes = 0;
      while (pending.length && batch.length < 64) {
        const next = pending[batch.length];
        if (!next) break;
        if (bytes + next.bytes > 524288) break;
        batch.push(next.event);
        bytes += next.bytes;
      }
      if (batch.length) {
        let accepted: boolean;
        try {
          accepted = await invokeLocal<boolean>('history.recordActivityBatch', {
            epoch: settings.epoch,
            events: batch,
          });
        } catch (error) {
          if (capturedGeneration !== generation) return true;
          if (!invalidInput(error)) throw error;
          // Native batches are atomic. Probe individually to isolate a permanently
          // rejected event without discarding valid neighbours or retrying it forever.
          for (const event of batch) {
            try {
              accepted = await invokeLocal<boolean>('history.recordActivityBatch', {
                epoch: settings.epoch,
                events: [event],
              });
              if (capturedGeneration !== generation) return true;
              if (!accepted) {
                cachedSettings = null;
                return false;
              }
            } catch (eventError) {
              if (capturedGeneration !== generation) return true;
              if (!invalidInput(eventError)) throw eventError;
              console.error('Discarding invalid history activity', event.event_id, eventError);
            }
            pending.shift();
          }
          if (!pending.length) pendingEpoch = null;
          return true;
        }
        if (capturedGeneration !== generation) return true;
        if (!accepted) {
          cachedSettings = null;
          return false;
        }
        pending.splice(0, batch.length);
      }
      if (!pending.length) pendingEpoch = null;
      return true;
    } catch (error) {
      if (capturedGeneration !== generation) return true;
      cachedSettings = null;
      console.error('Failed to flush history activities; retaining buffered events', error);
      return false;
    }
  };
  flushing = write();
  const success = await flushing;
  flushing = null;
  const delay = success ? 0 : retryDelay;
  if (capturedGeneration === generation)
    retryDelay = success ? 1000 : Math.min(retryDelay * 2, 10000);
  if (pending.length && timer === null)
    timer = setTimeout(() => {
      void flushBatch();
    }, delay);
  return success;
}
export async function flushActivities(): Promise<void> {
  do {
    if (!(await flushBatch()) && !(await flushBatch()))
      throw new Error('History activities are buffered for retry');
  } while (pending.length);
}
export function activityRecorder() {
  const capturedGeneration = generation;
  return Promise.resolve(
    (
      type: ActivityType,
      data: Record<string, unknown>,
      eventId: string = crypto.randomUUID(),
    ): Promise<void> => {
      if (capturedGeneration !== generation || cachedSettings?.enabled === false)
        return Promise.resolve();
      let event: ActivityEvent;
      let bytes: number;
      try {
        if (
          typeof eventId !== 'string' ||
          !eventId ||
          new TextEncoder().encode(eventId).length > 160
        )
          throw new Error('Invalid activity id');
        if (
          ![
            'operation',
            'navigation',
            'visibility',
            'exposure',
            'search',
            'queue',
            'recommendation',
            'catalog',
          ].includes(type)
        )
          throw new Error('Invalid activity type');
        const serialized = JSON.stringify({
          event_id: eventId,
          type,
          data: {
            schema_version: 1,
            renderer_run: rendererRun,
            sequence: ++sequence,
            monotonic_ms: performance.now(),
            tz_offset_min: -new Date().getTimezoneOffset(),
            occurred_at: Date.now(),
            ...data,
          },
        });
        bytes = new TextEncoder().encode(serialized).length;
        if (bytes > 262144) throw new Error('Activity exceeds storage limit');
        event = JSON.parse(serialized) as ActivityEvent;
        if (!event.data || typeof event.data !== 'object' || Array.isArray(event.data))
          throw new Error('Invalid activity data');
      } catch (error) {
        console.error('Discarding unserializable or invalid history activity', eventId, error);
        return Promise.resolve();
      }
      if (pending.length >= 4096) {
        console.error('Activity buffer is full');
        return Promise.resolve();
      }
      pending.push({ event, bytes });
      if (type === 'search' && typeof event.data.query === 'string')
        latestSearch = {
          query: event.data.query.trim(),
          event_id: eventId,
          search_id: event.data.search_id,
        };
      if (timer === null && !flushing)
        timer = setTimeout(() => {
          void flushBatch();
        }, 200);
      return Promise.resolve();
    },
  );
}

/** Records the decision separately from actual visibility and listening. */
export async function recordRecommendationDecision(
  decision: RecommendationDecision,
): Promise<void> {
  const record = await activityRecorder();
  const { candidates, ...header } = decision;
  await record('recommendation', { ...header, phase: 'decision' }, decision.decision_id);
  for (let index = 0; index < candidates.length; index++) {
    await record(
      'recommendation',
      { decision_id: decision.decision_id, index, candidate: candidates[index] },
      `${decision.decision_id}:${index}`,
    );
  }
}
