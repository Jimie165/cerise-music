import { useContext, type Ref } from 'react';
import LyricsAnnotation from '@/features/player/lyrics/LyricsAnnotation';
import { BeforeRomanizationUnmount } from '@/features/player/lyrics/karaokeWordReflowContext';

export default function KaraokeWordRomanization({
  text,
  visible,
  elementRef,
}: {
  text: string | undefined;
  visible: boolean;
  elementRef?: Ref<HTMLSpanElement> | undefined;
}) {
  const beforeHide = useContext(BeforeRomanizationUnmount);
  return (
    <span
      ref={text ? elementRef : undefined}
      className="karaoke-word-romanization"
      aria-hidden={!visible || !text || undefined}
    >
      <LyricsAnnotation visible={visible} onBeforeHide={beforeHide}>
        <span className="karaoke-word-romanization-text">{text?.trim()}</span>
      </LyricsAnnotation>
    </span>
  );
}
