import { selectArtworkColor } from '@/utils/artworkTheme';

function samplePixels(image: HTMLImageElement): ImageData | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, 32, 32);
  return context.getImageData(0, 0, 32, 32);
}

export function sampleArtworkColor(image: HTMLImageElement): number | null {
  const pixels = samplePixels(image);
  return pixels && selectArtworkColor(pixels.data, pixels.width);
}

type ColorListener = (color: number | null) => void;
interface PendingColor {
  version: number;
  id: number;
  listeners: Set<ColorListener>;
}

/** Owned by ContentTheme. Portraits and speculative cover sampling share the same work. */
export class ArtworkColorCache {
  private colors = new Map<string, { version: number; color: number | null }>();
  private pending = new Map<string, PendingColor>();
  private worker?: Worker;

  read(path: string, version?: number): number | null | undefined {
    const entry = this.colors.get(path);
    return entry && (version === undefined || entry.version === version) ? entry.color : undefined;
  }

  write(path: string, version: number, color: number | null) {
    if ((this.colors.get(path)?.version ?? -1) > version) return;
    const pending = this.pending.get(path);
    if (pending && pending.version <= version) {
      window.cancelIdleCallback(pending.id);
      this.pending.delete(path);
    }
    this.colors.delete(path);
    this.colors.set(path, { version, color });
    if (this.colors.size > 128) {
      const oldest = this.colors.keys().next().value;
      if (oldest !== undefined) this.colors.delete(oldest);
    }
    if (pending && pending.version <= version) pending.listeners.forEach((notify) => notify(color));
  }

  private colorWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./artworkColor.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = ({
      data,
    }: MessageEvent<{ path: string; version: number; color: number | null }>) => {
      const { path, version, color } = data;
      if (this.pending.get(path)?.version === version) this.write(path, version, color);
    };
    worker.onerror = (event) => {
      console.error('Artwork color sampling failed', event.message);
      this.dispose();
    };
    this.worker = worker;
    return worker;
  }

  prime(path: string, version: number, image: HTMLImageElement, notify?: ColorListener) {
    const cached = this.read(path, version);
    if (cached !== undefined) {
      notify?.(cached);
      return;
    }
    const previous = this.pending.get(path);
    // Speculative sampling never replaces work a portrait is waiting for.
    if (previous && !notify && (previous.version === version || previous.listeners.size)) return;
    // A speculative cover can be displayed without CORS. Prefer the portrait's readable
    // image and its deadline when the first visible consumer arrives.
    if (previous?.version === version && notify && previous.listeners.size) {
      previous.listeners.add(notify);
      return () => {
        previous.listeners.delete(notify);
      };
    }
    if (previous) window.cancelIdleCallback(previous.id);
    if (!notify && this.pending.size >= 16 && !previous) return;
    const listeners = previous?.listeners ?? new Set<ColorListener>();
    if (notify) listeners.add(notify);
    const source = image.currentSrc || image.src;
    const id = window.requestIdleCallback(
      () => {
        if ((image.currentSrc || image.src) !== source) {
          this.pending.delete(path);
          return;
        }
        let pixels: ImageData | null;
        try {
          pixels = samplePixels(image);
        } catch (error) {
          // A cross-origin image may be displayable but unreadable by canvas.
          this.pending.delete(path);
          if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
          listeners.forEach((listener) => listener(null));
          return;
        }
        if (!pixels) return this.write(path, version, null);
        this.colorWorker().postMessage({ path, version, pixels }, [pixels.data.buffer]);
      },
      notify ? { timeout: 500 } : undefined,
    );
    this.pending.set(path, { version, id, listeners });
    if (notify)
      return () => {
        listeners.delete(notify);
      };
  }

  dispose() {
    for (const task of this.pending.values()) window.cancelIdleCallback(task.id);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = undefined;
  }
}
