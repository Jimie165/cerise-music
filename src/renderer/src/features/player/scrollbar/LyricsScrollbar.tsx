import type { ComponentProps } from 'react';
import OverlayScrollbar from '@/components/common/OverlayScrollbar';
import { useThemeStore } from '@/store/useThemeStore';

/** The lyrics scrollbar can be hidden in Appearance settings. */
export default function LyricsScrollbar(props: ComponentProps<typeof OverlayScrollbar>) {
  const enabled = useThemeStore((state) => state.lyricsScrollbarEnabled);
  return <OverlayScrollbar {...props} enabled={props.enabled ?? enabled} />;
}
