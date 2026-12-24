import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import i18n from '@/i18n/index';
import { useEffect, useMemo, useRef, useState } from 'react';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import LoadingRing from '@/components/common/LoadingRing';
import OnlineAlbumCard from '@/features/online-music/OnlineAlbumCard';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import {
  loadRecommendation,
  recommendationEntry,
} from '@/features/online-music/onlineRecommendationCache';
import type { MusicProvider, OnlineAlbum } from '@/features/online-music/types';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';
import '@/features/online-music/OnlineDetailPage.css';
import { errorMessage } from '@/utils/errorMessage';

const DAY_MS = 86_400_000;

function parseReleaseTime(value: string): number {
  if (/^\d{11,}$/.test(value)) return Number(value);
  return Date.parse(value.replace(' ', 'T'));
}

function getMondayStart(timestamp: number): number {
  const date = new Date(timestamp);
  const day = date.getDay() || 7;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - (day - 1)).getTime();
}

type SourcedAlbum = OnlineAlbum & { provider: MusicProvider };
interface ReleaseGroup {
  key: string;
  label: string;
  albums: SourcedAlbum[];
}

function groupReleasesByTime(albums: SourcedAlbum[], t: TFunction): ReleaseGroup[] {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentWeekStart = getMondayStart(now.getTime());
  const groups = new Map<string, ReleaseGroup>();

  for (const album of albums) {
    const time = parseReleaseTime(album.release_date);
    let key = 'unknown';
    let label: string = t('online.earlier');
    if (!Number.isNaN(time) && time > 0) {
      if (time >= currentWeekStart) {
        key = `week:${currentWeekStart}`;
        label = t('online.thisWeek');
      } else if (time >= currentWeekStart - 7 * DAY_MS) {
        const lastWeekStart = currentWeekStart - 7 * DAY_MS;
        key = `week:${lastWeekStart}`;
        label = t('online.lastWeek');
      } else {
        const date = new Date(time);
        const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
        key = `day:${dayStart}`;
        label = date.toLocaleDateString(i18n.language, {
          year: date.getFullYear() === currentYear ? undefined : 'numeric',
          month: 'long',
          day: 'numeric',
        });
      }
    }
    const existing = groups.get(key);
    if (existing) {
      existing.albums.push(album);
    } else {
      groups.set(key, { key, label, albums: [album] });
    }
  }

  return [...groups.values()];
}

function ReleaseSectionGrid({ albums }: { albums: SourcedAlbum[] }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const contentWidth = useMainContentWidth(
    getSparseGridBreakpoints(albums.length, 'large'),
    hostRef,
  );
  return (
    <div ref={hostRef} className="content-grid-large-host">
      <div
        className="grid content-grid-large"
        style={getSparseGridStyle(contentWidth, albums.length, 24, 'large')}
      >
        {albums.map((album) => (
          <OnlineAlbumCard
            key={album.provider + album.id}
            album={album}
            provider={album.provider}
            showArtists
          />
        ))}
      </div>
    </div>
  );
}

export default function OnlineReleasesPage({
  provider,
  accountId,
}: {
  provider: MusicProvider;
  accountId: string;
}) {
  const { t } = useTranslation();
  const cacheKey = `${provider}:${accountId}/releases`;
  const [albums, setAlbums] = useState<OnlineAlbum[]>(
    () => recommendationEntry<OnlineAlbum>(cacheKey).items ?? [],
  );
  const [loading, setLoading] = useState(
    () => recommendationEntry<OnlineAlbum>(cacheKey).items === undefined,
  );
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let disposed = false;
    void loadRecommendation(
      cacheKey,
      () => onlineMusicService.newReleases(provider),
      false,
      retry > 0,
    )
      .then((items) => {
        if (!disposed) setAlbums(items);
      })
      .catch((reason) => {
        if (!disposed) {
          setError(errorMessage(reason));
        }
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [cacheKey, provider, retry]);

  const items = useMemo(() => albums.map((a) => ({ ...a, provider })), [albums, provider]);

  return (
    <div className="online-detail">
      <DetailScrollHeader />
      <div className="online-detail-content even-inset pb-10">
        <header className="online-collection-heading">
          <h1>{t('online.newReleases')}</h1>
        </header>
        {loading && albums.length === 0 && (
          <div aria-live="polite" className="online-detail-status">
            <LoadingRing label={t('online.loading')} />
          </div>
        )}
        {error && albums.length === 0 && (
          <div role="alert" className="online-detail-status">
            <p>{error}</p>
            <button
              type="button"
              className="online-detail-play"
              onClick={() => {
                setError('');
                setLoading(true);
                setRetry((value) => value + 1);
              }}
            >
              {t('common.retry')}
            </button>
          </div>
        )}
        {!loading && !error && !albums.length && (
          <p className="detail-secondary">{t('online.noReleases')}</p>
        )}
        <ReleaseGroups albums={items} />
      </div>
    </div>
  );
}

export function ReleaseGroups({ albums }: { albums: SourcedAlbum[] }) {
  const { t } = useTranslation();
  const groups = useMemo(() => groupReleasesByTime(albums, t), [albums, t]);
  return (
    <>
      {' '}
      {groups.length > 0 && (
        <div className="flex flex-col gap-10">
          {groups.map((group) => (
            <section key={group.key} aria-label={group.label}>
              <h2 className="mb-(--section-heading-gap) text-[18px] font-bold leading-6 tracking-[-0.015em] text-on-surface">
                {group.label}
              </h2>
              <ReleaseSectionGrid albums={group.albums} />
            </section>
          ))}
        </div>
      )}
    </>
  );
}
