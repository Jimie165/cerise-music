import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useThemeStore } from '@/store/useThemeStore';

const EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';

/** How far each edge of the glass lies inside the open sidebar; negative is outside. */
interface Insets {
  top: string;
  right: string;
  bottom: string;
  left: string;
}

const OPEN: Insets = { top: '0px', right: '0px', bottom: '0px', left: '0px' };

const clip = ({ top, bottom }: Insets) => `inset(${top} 0px ${bottom} 0px round 18px)`;

/**
 * Opens the sidebar out of the navigation capsule of a narrow macOS window and folds it back in.
 * Only the empty glass changes its size; the entries are laid out once and uncovered by a clip.
 */
export function useSidebarMorph(panelRef: RefObject<HTMLElement | null>, hidden: boolean) {
  const previous = useRef(hidden);
  const animations = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    if (previous.current === hidden) return;
    previous.current = hidden;
    const panel = panelRef.current;
    const capsule = document.querySelector<HTMLElement>('[data-navigation-capsule]');
    const glass = panel?.querySelector<HTMLElement>(':scope > .liquid-glass-surface');
    const content = panel?.querySelector<HTMLElement>(':scope > [data-sidebar-content]');
    if (!panel || !glass || !content) return;

    // A reversed animation continues from where the last one is.
    const running = animations.current.length > 0;
    const glassStyle = getComputedStyle(glass);
    const contentStyle = getComputedStyle(content);
    const current = {
      insets: {
        top: glassStyle.top,
        right: glassStyle.right,
        bottom: glassStyle.bottom,
        left: glassStyle.left,
      },
      opacity: contentStyle.opacity,
      filter: contentStyle.filter,
      glassOpacity: getComputedStyle(glass.children[0]).opacity,
      translate: capsule ? getComputedStyle(capsule).translate : 'none',
    };
    const stop = () => {
      for (const animation of animations.current) animation.cancel();
      animations.current = [];
      panel.removeAttribute('data-morphing');
    };
    stop();
    if (!capsule || useThemeStore.getState().reducedMotion) return;

    const from = capsule.getBoundingClientRect();
    const to = panel.getBoundingClientRect();
    const closed: Insets = {
      top: `${from.top - to.top}px`,
      right: `${to.right - from.right}px`,
      bottom: `${to.bottom - from.bottom}px`,
      left: `${from.left - to.left}px`,
    };
    const start = running ? current.insets : hidden ? OPEN : closed;
    const end = hidden ? closed : OPEN;
    const shift = `${to.left - from.left}px`;

    const play = (
      element: Element,
      frames: [Keyframe, Keyframe],
      timing: { delay?: number; duration: number },
      easing = EASING,
    ) => element.animate(frames, { ...timing, easing, fill: 'both' });
    // It reaches the corner before growing down, and folds up before leaving the corner.
    const sideways = hidden ? { delay: 60, duration: 320 } : { duration: 260 };
    const upright = hidden ? { duration: 260 } : { delay: 60, duration: 320 };

    panel.setAttribute('data-morphing', '');
    const played = [
      play(
        glass,
        [
          { left: start.left, right: start.right },
          { left: end.left, right: end.right },
        ],
        sideways,
      ),
      play(
        glass,
        [
          { top: start.top, bottom: start.bottom },
          { top: end.top, bottom: end.bottom },
        ],
        upright,
      ),
      play(content, [{ clipPath: clip(start) }, { clipPath: clip(end) }], upright),
      play(
        content,
        [
          running
            ? { opacity: current.opacity, filter: current.filter }
            : hidden
              ? { opacity: 1, filter: 'blur(0px)' }
              : { opacity: 0, filter: 'blur(6px)' },
          hidden ? { opacity: 0, filter: 'blur(6px)' } : { opacity: 1, filter: 'blur(0px)' },
        ],
        hidden ? { duration: 120 } : { delay: 120, duration: 200 },
        'ease-out',
      ),
      // The glass layers fade themselves: a translucent ancestor would empty their backdrop.
      ...[...glass.children].map((layer) =>
        play(
          layer,
          [
            { opacity: running ? current.glassOpacity : hidden ? 1 : 0 },
            { opacity: hidden ? 0 : 1 },
          ],
          hidden ? { delay: 280, duration: 100 } : { duration: 80 },
          'linear',
        ),
      ),
      play(
        capsule,
        [
          { translate: running ? current.translate : hidden ? shift : '0px' },
          { translate: hidden ? '0px' : shift },
        ],
        sideways,
      ),
    ];
    animations.current = played;
    void Promise.all(played.map((animation) => animation.finished)).then(stop, () => undefined);
  }, [hidden, panelRef]);
}
