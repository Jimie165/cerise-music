import type { ReactNode } from 'react';
import SharedCover from '@/components/common/SharedCover';
import CoverImage from '@/components/common/CoverImage';
import type { SongMetadata } from '@/types';
import type { CoverTransitionSource } from '@/utils/viewTransition';

interface AlbumDetailHeaderProps {
  name: string;
  artist: ReactNode;
  cover?: string | null;
  song?: SongMetadata;
  metadata: ReactNode;
  actions: ReactNode;
  transitionSource?: CoverTransitionSource;
}

export default function AlbumDetailHeader({
  name,
  artist,
  cover,
  song,
  metadata,
  actions,
  transitionSource,
}: AlbumDetailHeaderProps) {
  return (
    <div className="@container">
      <header className="flex flex-col items-center text-center @min-[720px]:flex-row @min-[720px]:items-stretch @min-[720px]:text-left gap-5 @min-[720px]:gap-7 mb-7 pt-6 relative z-10">
        <SharedCover
          source={transitionSource}
          className="w-[270px] max-w-full aspect-square rounded-[10px] shadow-[0_10px_20px_rgba(0,0,0,0.2)] ring-1 ring-black/[0.08] dark:ring-white/[0.08] bg-surface-container overflow-hidden shrink-0 relative z-10"
        >
          <CoverImage
            song={song}
            src={cover}
            className="absolute inset-0 w-full h-full object-cover"
            iconClassName="text-7xl opacity-40"
          />
        </SharedCover>
        <div className="flex w-full flex-col gap-4 min-w-0 flex-1 @min-[720px]:min-h-[270px] @min-[720px]:justify-between @min-[720px]:gap-0 @min-[720px]:w-auto">
          <div className="flex flex-1 flex-col justify-center">
            <h1 className="text-[22px] leading-[26px] @min-[720px]:text-[26px] @min-[720px]:leading-[30px] font-bold text-on-surface wrap-break-words tracking-[-0.015em]">
              {name}
            </h1>
            <div className="text-[22px] leading-[26px] @min-[720px]:text-[26px] @min-[720px]:leading-[30px] font-normal text-primary wrap-break-words [&_button:hover]:underline [&_a:hover]:underline">
              {artist}
            </div>
            <div className="mt-1.5 text-[12px] font-semibold uppercase tracking-[0.02em] text-on-surface-variant flex flex-wrap items-center justify-center @min-[720px]:justify-start gap-1.5">
              {metadata}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center @min-[720px]:justify-start gap-2.5 @min-[720px]:pt-4 w-full [&>.ml-auto]:ml-0 @min-[720px]:[&>.ml-auto]:ml-auto">
            {actions}
          </div>
        </div>
      </header>
    </div>
  );
}
