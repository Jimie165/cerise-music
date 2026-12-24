import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { IoInformation, IoPlay } from 'react-icons/io5';
import { circleButtonClassName } from '@/components/common/circleButton';
import CoverImage from '@/components/common/CoverImage';
import FavoriteArtistButton from '@/components/common/FavoriteArtistButton';
import type { MusicProvider, OnlineArtistDetail } from '@/features/online-music/types';

/**
 * A tiny pre-blurred copy drawn once and scaled up by the GPU. It stands in for a large CSS blur,
 * which the compositor would otherwise recompute on every scroll frame.
 */
function BlurredArtwork({
  image,
  width,
  blur,
  className,
}: {
  image: HTMLImageElement | null;
  width: number;
  blur: number;
  className: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !image?.naturalWidth) return;
    canvas.width = width;
    canvas.height = Math.max(1, Math.round((width * image.naturalHeight) / image.naturalWidth));
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.filter = `blur(${blur}px)`;
    // Overdraw past the edges so the blur does not fade into transparency at the border.
    const bleed = blur * 3;
    context.drawImage(image, -bleed, -bleed, width + bleed * 2, canvas.height + bleed * 2);
  }, [image, width, blur]);
  return <canvas ref={ref} aria-hidden="true" className={className} />;
}

export default function OnlineArtistHeader({
  artist,
  provider,
  playable,
  busy,
  onPlay,
  onInfo,
}: {
  artist: OnlineArtistDetail;
  provider: MusicProvider;
  playable: boolean;
  busy: boolean;
  onPlay: () => void;
  onInfo: () => void;
}) {
  const { t } = useTranslation();
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const banner = artist.banner;
  const content = (
    <>
      <h1>{artist.name}</h1>
      <div className="online-artist-actions">
        <button
          type="button"
          aria-label={t('online.artistInfo')}
          className={`${circleButtonClassName} online-artist-info size-9 disabled:pointer-events-none disabled:text-on-surface/40`}
          disabled={!artist.description}
          onClick={onInfo}
        >
          <IoInformation aria-hidden="true" className="size-6" />
        </button>
        <button
          type="button"
          aria-label={t('common.playItem', { name: artist.name })}
          className="online-artist-play"
          aria-busy={busy}
          disabled={!playable || busy}
          onClick={onPlay}
        >
          <IoPlay />
        </button>
        <div className="online-artist-favorite">
          <FavoriteArtistButton
            fillStarOnly
            artist={{ name: artist.name, provider, id: artist.id, cover: artist.cover }}
            className="size-9"
          />
        </div>
      </div>
    </>
  );

  if (banner)
    return (
      <header className="online-artist-hero online-artist-banner">
        <div aria-hidden="true" className="online-artist-banner-backdrop">
          <div className="online-artist-banner-photo">
            <CoverImage
              src={banner}
              thumbnail={false}
              fallback="artist"
              className="online-artist-banner-image"
              onImageLoad={setImage}
            />
            <BlurredArtwork
              image={image}
              width={160}
              blur={3}
              className="online-artist-banner-image online-artist-banner-soft"
            />
          </div>
          <BlurredArtwork
            image={image}
            width={160}
            blur={3}
            className="online-artist-banner-image online-artist-banner-frame"
          />
          <div className="online-artist-banner-tint" />
        </div>
        {content}
      </header>
    );

  return (
    <header className="online-artist-hero">
      <div aria-hidden="true" className="online-artist-glow">
        <BlurredArtwork image={image} width={48} blur={3} className="online-artist-glow-image" />
      </div>
      <div className="online-detail-artwork online-artist-portrait">
        <CoverImage src={artist.cover} thumbnail={512} fallback="artist" onImageLoad={setImage} />
      </div>
      {content}
    </header>
  );
}
