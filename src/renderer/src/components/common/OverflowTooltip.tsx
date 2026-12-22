import { useEffect, useState } from 'react';
import CustomTooltip from '@/components/common/CustomTooltip';

const HOVER_DELAY = 800;
/** Closer to the window top than this, the tooltip opens below the text instead. */
const MIN_TOP_SPACE = 80;

function isTruncated(element: HTMLElement): boolean {
  const overflowX = element.scrollWidth - element.clientWidth;
  const overflowY = element.scrollHeight - element.clientHeight;
  if (overflowX <= 0 && overflowY <= 0) return false;
  const style = getComputedStyle(element);
  if (overflowX > 0 && style.textOverflow === 'ellipsis' && style.overflowX !== 'visible')
    return true;
  // Glyphs taller than a tight line height overflow slightly without hiding a line.
  return style.webkitLineClamp !== 'none' && overflowY > parseFloat(style.lineHeight) / 2;
}

/** The outermost match wins: a clipped artist link should reveal every artist in its cell. */
function findTruncatedElement(target: Element): HTMLElement | null {
  let found: HTMLElement | null = null;
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (element instanceof HTMLElement && isTruncated(element)) found = element;
  }
  return found;
}

/** Shows the full text of any truncated text in the app on hover. */
export default function OverflowTooltip() {
  const [tooltip, setTooltip] = useState<{ text: string; rect: DOMRect } | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let timer = 0;

    const hide = () => {
      clearTimeout(timer);
      current = null;
      setVisible(false);
    };
    const handleMouseOver = (event: MouseEvent) => {
      const { target } = event;
      if (!(target instanceof Element) || current?.contains(target)) return;
      hide();
      if (event.buttons) return;
      timer = window.setTimeout(() => {
        const element = findTruncatedElement(target);
        // Text inside an active tooltip trigger already explains itself.
        if (!element || element.closest('[data-tooltip-active]')) return;
        const text = element.innerText.trim();
        if (!text) return;
        current = element;
        setTooltip({ text, rect: element.getBoundingClientRect() });
        setVisible(true);
      }, HOVER_DELAY);
    };
    const handleScroll = (event: Event) => {
      if (current && event.target instanceof Node && event.target.contains(current)) hide();
    };

    // Capture, so components that stop propagation are covered as well.
    document.addEventListener('mouseover', handleMouseOver, true);
    document.documentElement.addEventListener('mouseleave', hide);
    document.addEventListener('scroll', handleScroll, true);
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mouseover', handleMouseOver, true);
      document.documentElement.removeEventListener('mouseleave', hide);
      document.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('pointerdown', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);

  if (!tooltip) return null;
  const { text, rect } = tooltip;
  return (
    <div
      className="pointer-events-none fixed"
      style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
    >
      <CustomTooltip
        text={text}
        show={visible}
        placement={rect.top < MIN_TOP_SPACE ? 'bottom' : 'top'}
        className="h-full"
      >
        {null}
      </CustomTooltip>
    </div>
  );
}
