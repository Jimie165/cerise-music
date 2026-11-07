import { activityRecorder } from '@/services/activityService';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MusicProvider, OnlinePage } from '@/features/online-music/types';

/** Each category loads independently, so one platform error doesn't hide the other results. */
export default function useOnlineSearchPage<T extends { id: string }>(
  provider: MusicProvider,
  query: string,
  category: 'artists' | 'albums' | 'songs',
  fetchPage: (provider: MusicProvider, query: string, page: number) => Promise<OnlinePage<T>>,
  enabled = true,
) {
  const [result, setResult] = useState<{
    items: T[];
    hasMore: boolean;
    loading: boolean;
    error: string;
  }>({ items: [], hasMore: false, loading: enabled, error: '' });
  const page = useRef(0);
  const pending = useRef(false);
  const generation = useRef(0);
  const requestPage = useCallback(
    async (next: number, id: number) => {
      pending.current = true;
      setResult((previous) => ({ ...previous, loading: true, error: '' }));
      const record = await activityRecorder();
      const searchId = crypto.randomUUID();
      try {
        const data = await fetchPage(provider, query, next);
        if (generation.current !== id) return;
        void record('search', {
          search_id: searchId,
          scope: 'online',
          query,
          provider,
          category,
          page: next,
          status: 'success',
          has_more: data.has_more,
          results: data.items,
        }).catch(console.error);
        page.current = next;
        setResult((previous) => ({
          items:
            next === 1
              ? data.items
              : [
                  ...previous.items,
                  ...data.items.filter(
                    (item) => !previous.items.some((existing) => existing.id === item.id),
                  ),
                ],
          hasMore: data.has_more && data.items.length > 0,
          loading: false,
          error: '',
        }));
      } catch (error) {
        if (generation.current === id)
          void record('search', {
            search_id: searchId,
            query,
            provider,
            category,
            page: next,
            status: 'error',
            message: String(error),
          }).catch(console.error);
        if (generation.current === id)
          setResult((previous) => ({
            ...previous,
            loading: false,
            error:
              typeof error === 'string'
                ? error
                : error instanceof Error
                  ? error.message
                  : '搜索失败，请重试',
          }));
      } finally {
        if (generation.current === id) pending.current = false;
      }
    },
    [provider, query, fetchPage, category],
  );
  useEffect(() => {
    if (!enabled) return;
    const id = ++generation.current;
    page.current = 0;
    void Promise.resolve().then(() => {
      if (generation.current === id) void requestPage(1, id);
    });
    return () => {
      generation.current = id + 1;
    };
  }, [requestPage, enabled]);
  const loadMore = useCallback(() => {
    if (pending.current || !result.hasMore || result.error) return;
    void requestPage(page.current + 1, generation.current);
  }, [requestPage, result.hasMore, result.error]);
  const retry = () => {
    if (!pending.current) void requestPage(page.current + 1, generation.current);
  };
  return { ...result, loadMore, retry };
}
