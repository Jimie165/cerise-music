import { transportIcons } from '@/features/player/now-playing/controls/transportIconPaths';

interface NowPlayingTransportIconProps {
  icon: keyof typeof transportIcons;
  className: string;
}

export default function NowPlayingTransportIcon({ icon, className }: NowPlayingTransportIconProps) {
  const artwork = transportIcons[icon];

  return (
    <svg viewBox={artwork.viewBox} fill="currentColor" className={className} aria-hidden="true">
      {artwork.paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
