import { useTranslation } from 'react-i18next';
import type { ComponentProps } from 'react';
import LoadingRing from '@/components/common/LoadingRing';
import SongListView from '@/features/library/components/SongListView';

export function OnlineCollectionHeader({ name, title }: { name: string; title: string }) {
  return (
    <header className="online-collection-heading">
      <p>{name}</p>
      <h1>{title}</h1>
    </header>
  );
}

export default function OnlineSongCollection({
  name,
  title,
  loading,
  error,
  onRetry,
  ...listProps
}: ComponentProps<typeof SongListView> & {
  name: string;
  title: string;
  loading: boolean;
  error: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <OnlineCollectionHeader name={name} title={title} />
      <SongListView {...listProps} enableDelete={false} disableSort footerSpacerClassName="h-0" />
      {loading && (
        <p aria-live="polite" className="detail-secondary">
          <LoadingRing label={t('online.loading')} />
        </p>
      )}
      {error && (
        <p role="alert" className="online-albums-error">
          {error}
          <button type="button" onClick={onRetry}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {!loading && !error && !listProps.songs.length && (
        <p className="detail-secondary">{t('search.noMatchingSongs')}</p>
      )}
    </>
  );
}
