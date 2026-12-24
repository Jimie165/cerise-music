import { useTranslation } from 'react-i18next';
import {
  isPersonalizedActive,
  useOnlineMusicSettings,
} from '@/features/online-music/useOnlineMusicSettings';
import { useEffect, useState } from 'react';
import type { PortraitSource } from '@/features/home/usePersonalHome';
import { normalize } from '@/features/home/personalRecommendations';
import { personalRequest, paused, resumeTime } from '@/features/home/personalRequests';
import {
  loadRecommendation,
  recommendationEntry,
} from '@/features/online-music/onlineRecommendationCache';
import { openPersonalAlbum, useAlbumActions } from '@/features/home/components/useAlbumActions';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { AlbumCover } from '@/features/online-music/OnlineAlbumCard';
import { ArtistCard } from '@/features/online-music/OnlineArtistCard';
import { ReleaseGroups } from '@/features/online-music/OnlineReleasesPage';
import { openSongArtist } from '@/features/library/libraryNavigation';

import type { SongMetadata } from '@/types';
import type { Release } from '@/features/home/personalCatalog';
import type { Selection } from '@/features/home/personalRecommendations';
import { recommendationTitle } from '@/utils/recommendation';

export type PersonalGrid =
  | { kind: 'releases'; items: Release[] }
  | ({ kind: 'albums' | 'artists'; artistSources?: Record<string, PortraitSource> } & Selection);

function PersonalAlbum({ song }: { song: SongMetadata }) {
  const { busy, playAlbum } = useAlbumActions();
  const { album: name, online } = song;
  const artist = song.album_artist || song.artist;
  const cover = song.cover_path || '';
  const source = online ? { provider: online.provider, id: online.album_id } : undefined;
  const open = (element?: HTMLElement) => openPersonalAlbum(song, element);
  return (
    <article
      className="album-card"
      data-music-context-target
      data-history-target={'album:' + song.path}
    >
      <AlbumCover
        album={{ name, cover }}
        openAlbum={open}
        busy={busy}
        play={(mode) => playAlbum(name, artist, source, mode)}
      />
      <button
        type="button"
        className="album-card-name"
        onClick={(e) => open(e.currentTarget.closest('article') ?? undefined)}
      >
        {name}
      </button>
      <span className="detail-secondary block truncate">{artist}</span>
    </article>
  );
}

function PersonalArtist({ song, source }: { song: SongMetadata; source?: PortraitSource }) {
  const link = song.online?.artists?.[0];
  const name = link?.name || song.artist;
  const preferred = useOnlineMusicSettings((s) => s.provider);
  const enabled = useOnlineMusicSettings((s) => s.enabled && isPersonalizedActive(s));
  const provider = source?.provider ?? song.online?.provider ?? preferred;
  const id = source?.id || link?.id;
  const key = 'personal/portrait/' + provider + '/' + (id || 'name/' + normalize(name));
  const [portrait, setPortrait] = useState<{ key: string; cover: string }>();
  useEffect(() => {
    if (!enabled || source?.cover || (!id && !name)) return;
    let active = true;
    let timer: number | undefined;
    const allowed = () => {
      const settings = useOnlineMusicSettings.getState();
      return settings.enabled && isPersonalizedActive(settings);
    };
    async function fetchPortrait() {
      if (id) {
        const url = await personalRequest(provider, allowed, () =>
          window.cerise.online.catalog('personalArtistCover', provider, id, 1),
        );
        if (url) return [url];
      }
      const result = await personalRequest(provider, allowed, () =>
        window.cerise.online.catalog('searchArtists', provider, name, 1),
      );
      const match = result.items.find((item) =>
        id ? item.id === id : normalize(item.name) === normalize(name),
      );
      return match?.cover ? [match.cover] : [];
    }
    async function load() {
      try {
        const [cover] = await loadRecommendation(key, fetchPortrait);
        if (active && cover) setPortrait({ key, cover });
      } catch (error) {
        if (!active) return;
        const delay = resumeTime(provider) - Date.now();
        if (delay > 0) timer = window.setTimeout(() => void load(), delay);
        if (error !== paused) console.warn('艺人头像加载失败', error);
      }
    }
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [enabled, id, key, name, provider, source?.cover]);
  const cover =
    source?.cover ||
    (portrait?.key === key ? portrait.cover : recommendationEntry<string>(key).items?.[0]) ||
    '';
  return (
    <ArtistCard
      artist={{ name, cover, id: link?.id ?? name }}
      framed
      open={() => openSongArtist(song)}
      historyTarget={'artist:' + name}
    />
  );
}

export function GridCards({ grid }: { grid: Extract<PersonalGrid, { songs: SongMetadata[] }> }) {
  return grid.songs.map((song) =>
    grid.kind === 'albums' ? (
      <PersonalAlbum key={song.path} song={song} />
    ) : (
      <PersonalArtist key={song.path} song={song} source={grid.artistSources?.[song.path!]} />
    ),
  );
}

export default function PersonalDetail({ grid }: { grid: PersonalGrid }) {
  const { t } = useTranslation();
  return (
    <div className="online-detail">
      <DetailScrollHeader />
      <div className="online-detail-content even-inset pb-10">
        <header className="online-collection-heading">
          <h1>
            {grid.kind === 'releases'
              ? t('online.newReleases')
              : recommendationTitle(grid.recommendation)}
          </h1>
        </header>
        {grid.kind === 'releases' ? (
          <ReleaseGroups albums={grid.items.map((r) => ({ ...r.album, provider: r.provider }))} />
        ) : (
          <div className="content-grid-large-host">
            <div className="grid content-grid-large">
              <GridCards grid={grid} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
