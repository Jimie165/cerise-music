import type { Feed } from '@/features/home/usePersonalHome';

type Shelves = Feed['picks']['shelves'];

export function mergeGenres(previous: Shelves, ranked: Shelves, genresOnly: boolean) {
  const base = genresOnly ? previous : ranked;
  const shelves = base.filter((row) => row.category !== 'genre' && row.category !== 'decade_genre');
  for (const category of ['genre', 'decade_genre']) {
    const updated = ranked.filter((row) => row.category === category);
    shelves.push(
      ...(updated.length ? updated : previous.filter((row) => row.category === category)),
    );
  }
  return shelves;
}

// One last usable home per account combination, independent of the in-process catalogue expiry.
const maxAge = 7 * 86400000;
interface Snapshot {
  accountKey: string;
  scope: string;
  feed: Feed;
}

let database: Promise<IDBDatabase> | undefined;
function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('personal-home', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('snapshots');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = undefined;
      reject(request.error ?? new Error('无法读取首页缓存'));
    };
  }));
}

export async function restoreHome(accountKey: string, scope: string) {
  try {
    const db = await open();
    const snapshot = await new Promise<Snapshot | undefined>((resolve, reject) => {
      const request = db.transaction('snapshots').objectStore('snapshots').get(accountKey);
      request.onsuccess = () => resolve(request.result as Snapshot | undefined);
      request.onerror = () => reject(request.error ?? new Error('无法读取首页缓存'));
    });
    if (snapshot?.scope === scope && snapshot.feed.cutoff > Date.now() - maxAge)
      return snapshot.feed;
  } catch (error) {
    console.warn('读取个性化首页缓存失败', error);
  }
  return undefined;
}

export async function storeHome(snapshot?: Snapshot) {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readwrite');
      const store = tx.objectStore('snapshots');
      if (snapshot) store.put(snapshot, snapshot.accountKey);
      else store.clear();
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('首页缓存写入中断'));
    });
  } catch (error) {
    console.warn('更新个性化首页缓存失败', error);
  }
}
