import type { MusicProvider } from '@shared/music-catalog';
import {
  paused,
  personalRequest,
  promotePersonalRequest,
  type RequestPriority,
} from '@/features/home/personalRequests';

// Public metadata and account-scoped playlist snapshots share one cache.

interface CacheRow<T = unknown> {
  key: string;
  version?: string;
  value: T;
  expires: number;
}

const DB_NAME = 'personal-catalog-cache';
const STORE_NAME = 'entries';

const retention = 7 * 86400000;
let generation = 0;
export const catalogGeneration = () => generation;

export type CatalogRequest = <T>(fetch: () => Promise<T>) => Promise<T>;
interface CatalogLoad<T> {
  version?: string;
  refreshing?: boolean;
  readers: Set<() => boolean>;
  active: () => boolean;
  priority: RequestPriority;
  cached: Promise<CacheRow<T[]> | undefined>;
  result: Promise<T[]>;
}

const memory = new Map<string, CacheRow>();
const inFlight = new Map<string, CatalogLoad<unknown>>();
let dbPromise: Promise<IDBDatabase | null> | undefined;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const store = req.result.objectStoreNames.contains(STORE_NAME)
          ? req.transaction!.objectStore(STORE_NAME)
          : req.result.createObjectStore(STORE_NAME, { keyPath: 'key' });
        if (!store.indexNames.contains('expires')) store.createIndex('expires', 'expires');
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const cursor = store
          .index('expires')
          .openKeyCursor(IDBKeyRange.upperBound(Date.now() - retention));
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          store.delete(row.primaryKey);
          row.continue();
        };
        tx.onabort = () => console.warn('推荐缓存清理失败', tx.error);
        resolve(db);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet<T>(key: string): Promise<CacheRow<T> | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as CacheRow<T> | undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

function write(change: (store: IDBObjectStore) => void) {
  void openDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      change(tx.objectStore(STORE_NAME));
      tx.onabort = () => console.warn('推荐缓存写入失败', tx.error);
    } catch (error) {
      console.warn('推荐缓存写入失败', error);
    }
  });
}

const stats = new Map<string, { hits: number; misses: number; stale: number }>();
function count(key: string, kind: 'hits' | 'misses' | 'stale') {
  if (!import.meta.env?.DEV) return;
  const source = key.split(/[:/]/, 1)[0];
  const row = stats.get(source) ?? { hits: 0, misses: 0, stale: 0 };
  row[kind]++;
  stats.set(source, row);
  console.debug('[推荐缓存]', source, {
    ...row,
    hitRate: (row.hits + row.stale) / (row.hits + row.stale + row.misses),
  });
}

export function clearPersonalCatalog() {
  generation++;
  memory.clear();
  inFlight.clear();
  write((store) => store.clear());
}

async function readRow<T>(key: string, version?: string): Promise<CacheRow<T[]> | undefined> {
  const epoch = generation;
  let row = memory.get(key);
  if (!row) {
    const stored = await idbGet<T[]>(key);
    row = memory.get(key) ?? stored;
  }
  if (epoch !== generation || !row) return;
  if (row.expires + retention <= Date.now()) {
    memory.delete(key);
    write((store) => store.delete(key));
    return;
  }
  if (row.version !== version || !Array.isArray(row.value)) return;
  memory.set(key, row);
  return row as CacheRow<T[]>;
}

export function freshCatalog<T>(key: string): T[] | undefined {
  const row = memory.get(key);
  if (row && row.expires > Date.now()) return row.value as T[];
}

export async function peekCatalog<T>(key: string, version?: string): Promise<T[] | undefined> {
  const epoch = generation;
  const row = await readRow<T>(key, version);
  return epoch === generation ? row?.value : undefined;
}

export function isCurrentCatalog(key: string, items: unknown[]) {
  return memory.get(key)?.value === items;
}

export async function readPersistentCache<T>(
  key: string,
  ttlMs: number,
  fetch: (request: CatalogRequest, previous?: T[]) => Promise<T[]>,
  {
    provider,
    active: reader,
    priority = 'foreground',
    allowStale = true,
    version,
  }: {
    provider: MusicProvider;
    active: () => boolean;
    priority?: RequestPriority;
    allowStale?: boolean;
    version?: string;
  },
): Promise<T[]> {
  if (!reader()) return [];
  const epoch = generation;
  let load = inFlight.get(key) as CatalogLoad<T> | undefined;
  if (load && load.version === version) {
    load.readers.add(reader);
    if (priority === 'foreground' && load.priority === 'background') {
      load.priority = priority;
      promotePersonalRequest(provider, load.active);
    }
  } else {
    // Replacing or clearing a load detaches its queued requests and late writes.
    const readers = new Set([reader]);
    const active = (): boolean => {
      if (inFlight.get(key) !== job) return false;
      if (job.refreshing) return true;
      for (const current of readers) if (current()) return true;
      // Detach before the queue rejects, so a new reader cannot join a cancelled task.
      inFlight.delete(key);
      return false;
    };
    const cached = readRow<T>(key, version);
    const job: CatalogLoad<T> = {
      version,
      readers,
      active,
      priority,
      cached,
      result: cached
        .then(async (row) => {
          if (epoch !== generation) return [];
          if (row && row.expires > Date.now()) return row.value;
          const items = await fetch(
            (run) => personalRequest(provider, active, run, job.priority),
            row?.value,
          );
          if (active()) {
            const ttl = items.length ? ttlMs : Math.min(ttlMs, 3600000);
            const updated = { key, version, value: items, expires: Date.now() + ttl };
            memory.set(key, updated);
            write((store) => store.put(updated));
          }
          return items;
        })
        .finally(() => {
          if (inFlight.get(key) === job) inFlight.delete(key);
        }),
    };
    inFlight.set(key, job);
    load = job;
  }
  const row = await load.cached;
  if (row && row.expires > Date.now()) {
    count(key, 'hits');
  } else if (allowStale && row?.value.length) {
    count(key, 'stale');
    // A stale hit hands the refresh to the cache until replacement or clear.
    if (!load.refreshing) {
      load.refreshing = true;
      void load.result.catch((error) => {
        if (error !== paused) console.warn('推荐缓存后台更新失败', key.split(/[:/]/, 1)[0], error);
      });
    }
    return epoch === generation ? row.value : [];
  } else count(key, 'misses');
  const items = await load.result;
  return epoch === generation ? items : [];
}
