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
  return (
    <>
      <OnlineCollectionHeader name={name} title={title} />
      <SongListView {...listProps} enableDelete={false} disableSort footerSpacerClassName="h-0" />
      {loading && (
        <p aria-live="polite" className="detail-secondary">
          <LoadingRing label="正在加载…" />
        </p>
      )}
      {error && (
        <p role="alert" className="online-albums-error">
          {error}
          <button type="button" onClick={onRetry}>
            重试
          </button>
        </p>
      )}
      {!loading && !error && !listProps.songs.length && (
        <p className="detail-secondary">没有找到匹配的歌曲</p>
      )}
    </>
  );
}
