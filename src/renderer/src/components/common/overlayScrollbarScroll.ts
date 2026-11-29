export class OverlayScrollbarScroll {
  private frame: number | null = null;
  private motion: { element: HTMLElement; target: number; lastTime: number } | null = null;
  private readonly axis: 'top' | 'left';
  private readonly onSettled?: () => void;

  constructor(axis: 'top' | 'left' = 'top', onSettled?: () => void) {
    this.axis = axis;
    this.onSettled = onSettled;
  }

  private position(element: HTMLElement) {
    return this.axis === 'left' ? element.scrollLeft : element.scrollTop;
  }

  private max(element: HTMLElement) {
    return this.axis === 'left'
      ? element.scrollWidth - element.clientWidth
      : element.scrollHeight - element.clientHeight;
  }

  cancel() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    if (this.motion) {
      this.motion = null;
      this.onSettled?.();
    }
  }

  moveBy(element: HTMLElement, delta: number) {
    if (!Number.isFinite(delta) || delta === 0) return;
    this.moveTo(
      element,
      (this.motion?.element === element ? this.motion.target : this.position(element)) + delta,
    );
  }

  moveTo(element: HTMLElement, target: number) {
    if (!Number.isFinite(target)) return;
    if (this.motion?.element !== element) {
      this.cancel();
      this.motion = { element, target: this.position(element), lastTime: performance.now() };
    }
    this.motion.target = Math.max(0, Math.min(this.max(element), target));
    if (this.frame === null) this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = null;
    const motion = this.motion;
    if (!motion) return;
    const deltaMs = Math.min(64, Math.max(0, now - motion.lastTime));
    motion.lastTime = now;
    const max = Math.max(0, this.max(motion.element));
    motion.target = Math.min(max, motion.target);
    const position = this.position(motion.element);
    const remaining = motion.target - position;
    const finished = Math.abs(remaining) <= 0.5;
    const step =
      Math.sign(remaining) *
      Math.min(
        Math.abs(remaining),
        Math.max(1, Math.abs(remaining) * (1 - Math.exp(-deltaMs / 70))),
      );
    motion.element.scrollTo({
      [this.axis]: finished ? motion.target : position + step,
      behavior: 'instant',
    });
    if (finished) this.cancel();
    else this.frame = requestAnimationFrame(this.tick);
  };
}
