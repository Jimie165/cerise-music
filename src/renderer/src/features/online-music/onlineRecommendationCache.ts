interface RecommendationEntry<T> {
  items?: T[];
  expiresAt: number;
  pending: Promise<T[]> | undefined;
}

const cache = new Map<string, RecommendationEntry<unknown>>();
const hour = 60 * 60 * 1000;

export function recommendationEntry<T>(key: string): RecommendationEntry<T> {
  let entry = cache.get(key);
  if (!entry) {
    entry = { expiresAt: 0, pending: undefined };
    cache.set(key, entry);
  }
  return entry as RecommendationEntry<T>;
}

/** Invalidation detaches pending requests too, so an old account cannot repopulate the cache. */
export function clearRecommendationCache(scope?: string) {
  for (const key of cache.keys()) {
    if (!scope || key.startsWith(`${scope}/`)) cache.delete(key);
  }
}

export function loadRecommendation<T>(
  key: string,
  fetch: () => Promise<T[]>,
  daily = false,
  force = false,
): Promise<T[]> {
  const entry = recommendationEntry<T>(key);
  if (entry.pending) return entry.pending;
  if (!force && entry.items !== undefined && Date.now() < entry.expiresAt)
    return Promise.resolve(entry.items);

  entry.pending = Promise.resolve()
    .then(fetch)
    .then((items) => {
      // Retain references when revalidation returns the same content.
      if (JSON.stringify(entry.items) !== JSON.stringify(items)) entry.items = items;
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
      entry.expiresAt = daily ? midnight : Math.min(now.getTime() + hour, midnight);
      return entry.items!;
    })
    .finally(() => {
      entry.pending = undefined;
    });
  return entry.pending;
}
