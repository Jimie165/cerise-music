import { Component, createRef, type ComponentPropsWithoutRef } from 'react';
import { BeforeRomanizationUnmount } from '@/features/player/lyrics/karaokeWordReflowContext';
import { useThemeStore } from '@/store/useThemeStore';

type WordPositions = Map<HTMLElement, { x: number; y: number }>;
type Props = ComponentPropsWithoutRef<'span'> & { romanizationVisible?: boolean };

/** Move lyric groups between their old and new positions without touching karaoke transforms. */
export default class KaraokeWordReflow extends Component<Props, object, WordPositions | null> {
  private readonly root = createRef<HTMLSpanElement>();
  private animations: Animation[] = [];
  private collapseObserver: MutationObserver | null = null;

  private readPositions(): WordPositions {
    const positions: WordPositions = new Map();
    const root = this.root.current;
    if (!root) return positions;
    const bounds = root.getBoundingClientRect();
    const scale = bounds.width / root.offsetWidth || 1;
    for (const word of root.querySelectorAll<HTMLElement>('[data-lyrics-word-group]')) {
      const box = word.getBoundingClientRect();
      positions.set(word, {
        x: (box.left - bounds.left) / scale,
        y: (box.top - bounds.top) / scale,
      });
    }
    return positions;
  }

  private moveWords(previous: WordPositions) {
    this.animations.forEach((animation) => animation.cancel());
    this.animations = [];
    for (const [word, target] of this.readPositions()) {
      const start = previous.get(word);
      if (!start) continue;
      const x = start.x - target.x;
      const y = start.y - target.y;
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
      this.animations.push(
        word.animate([{ translate: `${x}px ${y}px` }, { translate: '0px 0px' }], {
          duration: 200,
          easing: 'ease-out',
        }),
      );
    }
  }

  private beforeCollapse = () => {
    const root = this.root.current;
    if (!root || this.collapseObserver || this.props.romanizationVisible) return;
    // The exit fade keeps the pronunciation width until its content is removed.
    const previous = this.readPositions();
    this.collapseObserver = new MutationObserver(() => {
      this.collapseObserver?.disconnect();
      this.collapseObserver = null;
      this.moveWords(previous);
    });
    this.collapseObserver.observe(root, { childList: true, subtree: true });
  };

  getSnapshotBeforeUpdate(previous: Props): WordPositions | null {
    if (previous.romanizationVisible === this.props.romanizationVisible) return null;
    if (useThemeStore.getState().reducedMotion) return null;
    return this.readPositions();
  }

  componentDidUpdate(
    _previousProps: Props,
    _previousState: object,
    snapshot: WordPositions | null,
  ) {
    if (!snapshot) return;
    this.collapseObserver?.disconnect();
    this.collapseObserver = null;
    this.moveWords(snapshot);
  }

  componentWillUnmount() {
    this.collapseObserver?.disconnect();
    this.animations.forEach((animation) => animation.cancel());
  }

  render() {
    const { romanizationVisible: _, ...props } = this.props;
    return (
      <BeforeRomanizationUnmount.Provider value={this.beforeCollapse}>
        <span {...props} ref={this.root} />
      </BeforeRomanizationUnmount.Provider>
    );
  }
}
