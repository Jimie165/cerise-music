import type { ComponentProps } from 'react';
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
      <SongListView
        {...listProps}
        headerTopClassName="top-28"
        enableDelete={false}
        disableSort
        footerSpacerClassName="h-4"
      />
      {loading && (
        <p aria-live="polite" className="online-detail-secondary">
          正在加载…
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
        <p className="online-detail-secondary">没有找到匹配的歌曲</p>
      )}
    </>
  );
}
