import { useTranslation } from 'react-i18next';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import AudioQualityButton from '@/features/player/controls/AudioQualityButton';
import { openSongAlbum, openSongArtist } from '@/features/library/libraryNavigation';
import { canOpenSongAlbum, canOpenSongArtist } from '@/utils/musicItemUtils';
import { IoStar } from 'react-icons/io5';
import { FiMaximize2 } from 'react-icons/fi';
import { useRef } from 'react';

import type { SongMetadata } from '@/types';
import CoverImage from '@/components/common/CoverImage';
import OverflowMarquee from '@/components/common/OverflowMarquee';
import { useLibraryStore } from '@/store/useLibraryStore';
import { getLoadedCoverPreview } from '@/utils/viewTransition';

interface SongInfoProps {
  metadata: SongMetadata | null;
  restoringSong?: SongMetadata;
  onToggleFullScreen: () => void;
  /** Too narrow for the audio quality button. */
  isMini?: boolean;
}

export default function SongInfo({
  metadata: activeSong,
  restoringSong,
  onToggleFullScreen,
  isMini = false,
}: SongInfoProps) {
  const { t } = useTranslation();
  const metadata = activeSong ?? restoringSong;
  const isFavorite = useLibraryStore((s) =>
    metadata && s.favoritesLoaded ? s.isFavorite(metadata) : metadata?.is_favorite,
  );
  const coverRef = useRef<HTMLButtonElement>(null);
  const canNavigate = !!metadata && (typeof metadata.id === 'number' || Boolean(metadata.online));

  return (
    <div className="player-song-info flex min-w-0 origin-[25%_50%] justify-start [clip-path:inset(-8px)] transition-[opacity,filter,transform,clip-path] duration-450 ease-(--spring-info-out)">
      <div className="flex h-14 w-full min-w-0 items-center text-left">
        <button
          ref={coverRef}
          type="button"
          aria-label={t('player.open')}
          disabled={!!restoringSong}
          onClick={onToggleFullScreen}
          className="group/cover relative mr-2 flex size-8.5 shrink-0 items-center justify-center overflow-hidden rounded-cover-sm bg-surface-container shadow-sm ring-1 ring-(--player-cover-ring) transition-transform duration-150 hover:scale-105 focus-visible:scale-105"
        >
          <CoverImage
            thumbnail={128}
            song={activeSong}
            className="w-full h-full object-cover"
            iconClassName="text-2xl text-on-surface-variant"
          />
          <span className="absolute inset-0 flex items-center justify-center bg-black/30 text-white opacity-0 transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100">
            <FiMaximize2 className="text-base" />
          </span>
        </button>

        <div className="flex min-w-0 flex-1 flex-col justify-center pr-1">
          <div className="flex w-full min-w-0 items-center gap-1 text-[13px] font-semibold leading-4 text-on-surface">
            <OverflowMarquee
              className="shrink"
              leadingFade="6px"
              resetToken={`title-${metadata?.path || metadata?.title || 'empty'}`}
            >
              <span className="whitespace-nowrap">{metadata?.title || t('common.notPlaying')}</span>
            </OverflowMarquee>
            {isFavorite && <IoStar className="text-primary text-xs shrink-0" />}
          </div>
          <OverflowMarquee
            className="w-full text-[12px] leading-3.75 font-medium text-on-surface-variant"
            contentClassName="flex w-max items-center whitespace-nowrap"
            leadingFade="6px"
            resetToken={`meta-${metadata?.path || metadata?.artist || 'empty'}-${metadata?.album || ''}`}
          >
            {metadata?.online?.artists?.length ? (
              <OnlineArtistLinks
                artists={metadata.online.artists}
                provider={metadata.online.provider}
                linkClassName="hover:text-on-surface hover:underline"
              />
            ) : (
              <button
                type="button"
                disabled={!canNavigate || !metadata || !canOpenSongArtist(metadata)}
                onClick={(e) => {
                  if (!canNavigate || !metadata || !canOpenSongArtist(metadata)) return;
                  e.stopPropagation();
                  openSongArtist(metadata);
                }}
                className="text-left enabled:cursor-pointer enabled:hover:text-on-surface enabled:hover:underline disabled:cursor-default"
              >
                {metadata?.artist || 'Cerise Music'}
              </button>
            )}
            {metadata?.album && (
              <>
                <span>{' — '}</span>
                <button
                  type="button"
                  disabled={!canNavigate || !canOpenSongAlbum(metadata)}
                  onClick={() =>
                    openSongAlbum(metadata, {
                      coverPreview: getLoadedCoverPreview(coverRef.current),
                    })
                  }
                  className="text-left enabled:cursor-pointer enabled:hover:text-on-surface enabled:hover:underline disabled:cursor-default"
                >
                  {metadata.album}
                </button>
              </>
            )}
          </OverflowMarquee>
        </div>
        {!isMini && <AudioQualityButton metadata={activeSong} className="mx-3 shrink-0" />}
      </div>
    </div>
  );
}
