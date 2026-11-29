// Paint outside the panel's stacking context and map its masks onto the painted thumb.
export function blendOverlayScrollbar(bar: HTMLElement, thumb: HTMLElement, viewport: HTMLElement) {
  const root = bar.closest<HTMLElement>('[data-now-playing-root]');
  if (!root) return;

  const layer = document.createElement('div');
  layer.className = 'overlay-scrollbar-blend-thumb';
  layer.setAttribute('aria-hidden', 'true');
  root.append(layer);
  bar.setAttribute('data-blended-thumb', '');

  const layers = new Set<HTMLElement>();
  for (const source of [bar, viewport]) {
    for (
      let parent: HTMLElement | null = source;
      parent && parent !== root;
      parent = parent.parentElement
    ) {
      layers.add(parent);
    }
  }

  let frame: number | null = null;
  const refresh = () => {
    if (frame === null) frame = requestAnimationFrame(draw);
  };
  const draw = () => {
    frame = null;
    let opacity = bar.hidden ? 0 : Number(getComputedStyle(bar).opacity);
    if (opacity > 0) {
      const bounds = root.getBoundingClientRect();
      const rect = thumb.getBoundingClientRect();
      const scaleX = bounds.width / root.offsetWidth;
      const scaleY = bounds.height / root.offsetHeight;
      for (
        let parent = bar.parentElement;
        parent && parent !== root;
        parent = parent.parentElement
      ) {
        opacity *= Number(getComputedStyle(parent).opacity);
      }
      if (scaleX > 0 && scaleY > 0) {
        const masks: string[] = [];
        const positions: string[] = [];
        const sizes: string[] = [];
        for (const element of layers) {
          const mask = getComputedStyle(element).maskImage;
          if (mask === 'none') continue;
          const box = element.getBoundingClientRect();
          masks.push(mask);
          positions.push(`${(box.left - rect.left) / scaleX}px ${(box.top - rect.top) / scaleY}px`);
          sizes.push(`${box.width / scaleX}px ${box.height / scaleY}px`);
        }
        Object.assign(layer.style, {
          left: `${(rect.left - bounds.left) / scaleX}px`,
          top: `${(rect.top - bounds.top) / scaleY}px`,
          width: `${rect.width / scaleX}px`,
          height: `${rect.height / scaleY}px`,
          opacity: String(opacity),
          maskImage: masks.join(', ') || 'none',
          maskPosition: positions.join(', '),
          maskSize: sizes.join(', '),
        });
      } else layer.style.opacity = '0';
    } else layer.style.opacity = '0';

    if (!bar.hidden && bar.getAnimations({ subtree: true }).length > 0) refresh();
  };

  const observer = new MutationObserver(refresh);
  observer.observe(thumb, { attributeFilter: ['style'] });
  observer.observe(bar, {
    attributeFilter: ['data-scrolling', 'data-dragging', 'hidden', 'style'],
  });
  for (const element of layers) {
    if (element !== bar) observer.observe(element, { attributeFilter: ['style', 'class'] });
  }
  bar.addEventListener('transitionrun', refresh);
  const resizeObserver = new ResizeObserver(refresh);
  resizeObserver.observe(root);
  resizeObserver.observe(bar);
  resizeObserver.observe(viewport);
  refresh();
  return () => {
    if (frame !== null) cancelAnimationFrame(frame);
    observer.disconnect();
    resizeObserver.disconnect();
    bar.removeEventListener('transitionrun', refresh);
    bar.removeAttribute('data-blended-thumb');
    layer.remove();
  };
}
