/**
 * Refractive "Liquid Glass" engine adapted from gentpan/liquidglass.
 *
 * Generates a runtime displacement map from a rounded-rectangle / capsule lens shape
 * (R/G = horizontal/vertical Snell refraction bend, B = directional rim specular highlight,
 * A = anti-aliased lens coverage) and drives an SVG filter graph (`feDisplacementMap` +
 * optional chromatic dispersion + specular rim pass).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const NEUTRAL = 128;
const MAP_CACHE_SIZE = 48;

export interface LiquidGlassOptics {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  refraction: number;
  bezel: number;
  curvature: number;
  ior: number;
  invert: boolean;
  chroma: number;
  blur: number;
  specular: number;
  specularWidth: number;
  lightAngle: number;
  mapScale: number;
}

export interface CreateGlassOptions extends Partial<LiquidGlassOptics> {
  mode?: 'content' | 'backdrop';
  fit?: boolean;
  clip?: boolean;
  fallback?: string;
  sync?: boolean;
  hidden?: boolean;
}

export interface LiquidGlassController {
  update: (next?: CreateGlassOptions) => void;
  flush: () => void;
  readonly params: LiquidGlassOptics;
  readonly filterId: string;
  destroy: () => void;
}

export const LIQUID_GLASS_DEFAULTS: Readonly<LiquidGlassOptics> = Object.freeze({
  x: 0,
  y: 0,
  width: 120,
  height: 64,
  radius: 32,
  refraction: 22,
  bezel: 0.85,
  curvature: 2.8,
  ior: 1.5,
  invert: false,
  chroma: 0.18,
  blur: 1,
  specular: 0.85,
  specularWidth: 2,
  lightAngle: -115,
  mapScale: 0,
});

const MAP_KEYS: ReadonlyArray<keyof LiquidGlassOptics> = [
  'width',
  'height',
  'radius',
  'bezel',
  'curvature',
  'ior',
  'invert',
  'specular',
  'specularWidth',
  'lightAngle',
];

const OPTIC_KEYS = Object.keys(LIQUID_GLASS_DEFAULTS) as ReadonlyArray<keyof LiquidGlassOptics>;

export type BrowserEngine = 'blink' | 'webkit' | 'gecko' | 'unknown';

interface NavigatorUABrand {
  brand: string;
}

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    brands?: NavigatorUABrand[];
  };
}

function detectEngine(): BrowserEngine {
  if (typeof navigator === 'undefined') return 'unknown';
  const nav = navigator as NavigatorWithUAData;
  const brands = nav.userAgentData?.brands;
  if (brands?.some((b) => /Chromium/.test(b.brand))) return 'blink';
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) return 'gecko';
  if (/AppleWebKit\//.test(ua) && !/Chrome\/|Chromium\/|Edg\//.test(ua)) return 'webkit';
  return /Chrome\//.test(ua) ? 'blink' : 'unknown';
}

export const engine: BrowserEngine = detectEngine();

const profileCache = new Map<string, Float32Array>();

function profileTable(curvature: number, ior: number): Float32Array {
  const key = `${curvature}|${ior}`;
  const cached = profileCache.get(key);
  if (cached) return cached;

  const N = 512;
  const table = new Float32Array(N + 1);
  let max = 0;
  for (let i = 0; i <= N; i++) {
    const s = Math.min(i / N, 1 - 1e-6);
    const a = Math.pow(1 - s, curvature);
    const slope =
      Math.pow(1 - s, curvature - 1) * Math.pow(Math.max(1 - a, 1e-9), 1 / curvature - 1);
    const theta = Math.atan(slope);
    const refracted = Math.asin(Math.sin(theta) / ior);
    const bend = Math.tan(theta - refracted);
    table[i] = bend;
    if (bend > max) max = bend;
  }
  for (let i = 0; i <= N; i++) {
    table[i] /= max || 1;
  }
  table[N] = 0;
  profileCache.set(key, table);
  return table;
}

function rimLight(rim: number, facing: number): number {
  const shade = 0.12 + 0.88 * (facing > 0 ? facing : -0.4 * facing);
  return NEUTRAL + Math.round(127 * Math.min(1, rim * shade));
}

function writePixel(
  px: Uint8ClampedArray,
  offset: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  px[offset] = r;
  px[offset + 1] = g;
  px[offset + 2] = b;
  px[offset + 3] = a;
}

export function renderLensMap(
  options: Partial<LiquidGlassOptics> = {},
  scale = 1,
): { canvas: HTMLCanvasElement; width: number; height: number; scale: number } {
  const p: LiquidGlassOptics = { ...LIQUID_GLASS_DEFAULTS, ...options };
  const w = Math.max(2, Math.round(p.width * scale));
  const h = Math.max(2, Math.round(p.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { canvas, width: w, height: h, scale };
  }

  const image = ctx.createImageData(w, h);
  const px = image.data;

  const sx = p.width / w;
  const sy = p.height / h;
  const hw = p.width / 2;
  const hh = p.height / 2;
  const r = Math.max(0, Math.min(p.radius, hw, hh));
  const bezel = Math.max(0.5, p.bezel * Math.min(hw, hh));
  const table = profileTable(p.curvature, p.ior);
  const N = table.length - 1;
  const rimWidth = Math.max(0.5, p.specularWidth);
  const aa = Math.max(sx, sy);
  const angle = (p.lightAngle * Math.PI) / 180;
  const lx = Math.cos(angle);
  const ly = Math.sin(angle);
  const dir = p.invert ? -1 : 1;

  const qw = Math.ceil(w / 2);
  const qh = Math.ceil(h / 2);
  for (let j = 0; j < qh; j++) {
    const y = (j + 0.5) * sy - hh;
    for (let i = 0; i < qw; i++) {
      const x = (i + 0.5) * sx - hw;
      const qx = -x - (hw - r);
      const qy = -y - (hh - r);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const corner = Math.hypot(ox, oy);
      const dist = corner + Math.min(Math.max(qx, qy), 0) - r;
      const alpha = Math.min(1, Math.max(0, 0.5 - dist / aa));
      if (alpha <= 0) continue;

      let nx: number;
      let ny: number;
      if (qx > 0 && qy > 0) {
        nx = ox / corner;
        ny = oy / corner;
      } else if (qx > qy) {
        nx = 1;
        ny = 0;
      } else {
        nx = 0;
        ny = 1;
      }

      const inset = Math.max(0, -dist);
      const s = inset / bezel;
      const m = s >= 1 ? 0 : table[Math.min(N, Math.round(s * N))];
      const bx = Math.round(127 * m * nx * dir);
      const by = Math.round(127 * m * ny * dir);

      const crisp = Math.max(0, 1 - inset / rimWidth);
      const glow = Math.max(0, 1 - inset / (rimWidth * 5));
      const rim = p.specular * (crisp * crisp + 0.3 * glow * glow);
      const a = Math.round(alpha * 255);

      const i2 = w - 1 - i;
      const j2 = h - 1 - j;
      writePixel(
        px,
        (j * w + i) * 4,
        NEUTRAL + bx,
        NEUTRAL + by,
        rimLight(rim, -nx * lx - ny * ly),
        a,
      );
      if (i2 !== i) {
        writePixel(
          px,
          (j * w + i2) * 4,
          NEUTRAL - bx,
          NEUTRAL + by,
          rimLight(rim, nx * lx - ny * ly),
          a,
        );
      }
      if (j2 !== j) {
        writePixel(
          px,
          (j2 * w + i) * 4,
          NEUTRAL + bx,
          NEUTRAL - by,
          rimLight(rim, -nx * lx + ny * ly),
          a,
        );
      }
      if (i2 !== i && j2 !== j) {
        writePixel(
          px,
          (j2 * w + i2) * 4,
          NEUTRAL - bx,
          NEUTRAL - by,
          rimLight(rim, nx * lx + ny * ly),
          a,
        );
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return { canvas, width: w, height: h, scale };
}

interface MapCacheEntry {
  key: string;
  url: string;
  decoded: boolean;
  ready: Promise<void>;
}

const mapCache = new Map<string, MapCacheEntry>();

function mapKeyOf(p: LiquidGlassOptics, scale: number): string {
  const effectiveRadius = Math.max(0, Math.min(p.radius, p.width / 2, p.height / 2));
  return MAP_KEYS.map((k) => (k === 'radius' ? effectiveRadius : p[k])).join('|') + '|' + scale;
}

function lensMap(p: LiquidGlassOptics, scale: number, key: string): MapCacheEntry {
  const existing = mapCache.get(key);
  if (existing) {
    mapCache.delete(key);
    mapCache.set(key, existing);
    return existing;
  }

  const url = renderLensMap(p, scale).canvas.toDataURL('image/png');
  const img = new Image();
  img.src = url;
  const entry: MapCacheEntry = {
    key,
    url,
    decoded: false,
    ready: img
      .decode()
      .catch(() => {})
      .then(() => {
        entry.decoded = true;
      }),
  };

  if (mapCache.size >= MAP_CACHE_SIZE) {
    const oldestKey = mapCache.keys().next().value;
    if (oldestKey !== undefined) {
      mapCache.delete(oldestKey);
    }
  }
  mapCache.set(key, entry);
  return entry;
}

let svgRoot: SVGSVGElement | null = null;

function defsNode(): SVGDefsElement {
  if (svgRoot?.isConnected && svgRoot.firstChild instanceof SVGDefsElement) {
    return svgRoot.firstChild;
  }
  svgRoot = document.createElementNS(SVG_NS, 'svg');
  svgRoot.setAttribute('aria-hidden', 'true');
  svgRoot.setAttribute('width', '0');
  svgRoot.setAttribute('height', '0');
  svgRoot.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
  const defs = document.createElementNS(SVG_NS, 'defs');
  svgRoot.appendChild(defs);
  document.body.appendChild(svgRoot);
  return defs;
}

function createSvgNode(name: string, attrs: Record<string, string | number>): SVGElement {
  const n = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) {
    n.setAttribute(k, String(v));
  }
  return n;
}

const CHANNELS = [
  '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0',
  '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0',
  '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0',
] as const;

interface FilterGraph {
  image: SVGElement;
  aspect: SVGElement | null;
  blur: SVGElement | null;
  displace: SVGElement[];
  lensRect: SVGElement[];
}

function buildGraph(filter: SVGElement, p: LiquidGlassOptics): FilterGraph {
  filter.replaceChildren();
  const lensRect: SVGElement[] = [];
  const add = (
    name: string,
    attrs: Record<string, string | number>,
    inLens = false,
  ): SVGElement => {
    const n = createSvgNode(name, attrs);
    filter.appendChild(n);
    if (inLens) lensRect.push(n);
    return n;
  };

  add(
    'feFlood',
    { 'flood-color': 'rgb(128,128,128)', 'flood-opacity': '1', result: 'neutral' },
    true,
  );
  const image = add('feImage', { preserveAspectRatio: 'none', result: 'lensShape' }, true);
  add('feComposite', { in: 'lensShape', in2: 'neutral', operator: 'over', result: 'map' }, true);
  const aspect =
    engine === 'webkit'
      ? add('feColorMatrix', { in: 'map', type: 'matrix', result: 'bend' }, true)
      : null;
  const bendMap = aspect ? 'bend' : 'map';

  let source = 'SourceGraphic';
  let blur: SVGElement | null = null;
  if (p.blur > 0) {
    blur = add('feGaussianBlur', { in: 'SourceGraphic', edgeMode: 'duplicate', result: 'frosted' });
    source = 'frosted';
  }

  const displace: SVGElement[] = [];
  if (p.chroma > 0) {
    CHANNELS.forEach((values, i) => {
      displace.push(
        add(
          'feDisplacementMap',
          { in: source, in2: bendMap, xChannelSelector: 'R', yChannelSelector: 'G' },
          true,
        ),
      );
      add('feColorMatrix', { type: 'matrix', values, result: `ch${i}` }, true);
    });
    add(
      'feComposite',
      { in: 'ch0', in2: 'ch1', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'rg' },
      true,
    );
    add(
      'feComposite',
      {
        in: 'rg',
        in2: 'ch2',
        operator: 'arithmetic',
        k1: 0,
        k2: 1,
        k3: 1,
        k4: 0,
        result: 'refracted',
      },
      true,
    );
  } else {
    displace.push(
      add(
        'feDisplacementMap',
        {
          in: source,
          in2: bendMap,
          xChannelSelector: 'R',
          yChannelSelector: 'G',
          result: 'refracted',
        },
        true,
      ),
    );
  }

  let lit = 'refracted';
  if (p.specular > 0) {
    add(
      'feColorMatrix',
      {
        in: 'map',
        type: 'matrix',
        values: `0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 2 0 ${-(2 * NEUTRAL) / 255}`,
        result: 'rim',
      },
      true,
    );
    add(
      'feComposite',
      {
        in: 'rim',
        in2: 'refracted',
        operator: 'arithmetic',
        k1: 0,
        k2: 1,
        k3: 1,
        k4: 0,
        result: 'lit',
      },
      true,
    );
    lit = 'lit';
  }

  add('feComposite', { in: lit, in2: 'lensShape', operator: 'in', result: 'lens' }, true);
  add('feComposite', { in: 'SourceGraphic', in2: 'lensShape', operator: 'out', result: 'outside' });
  add('feComposite', { in: 'lens', in2: 'outside', operator: 'over' });

  return { image, aspect, blur, displace, lensRect };
}

function bendScale(px: number, w: number, h: number): { scale: number; kx: number; ky: number } {
  if (engine === 'webkit') {
    const m = Math.min(w, h);
    return { scale: (2 * px) / m, kx: m / w, ky: m / h };
  }
  if (engine === 'gecko') {
    return { scale: (2 * px) / Math.sqrt((w * w + h * h) / 2), kx: 1, ky: 1 };
  }
  return { scale: (2 * px) / w, kx: 1, ky: 1 };
}

function setRect(n: SVGElement, x: number, y: number, w: number, h: number): void {
  n.setAttribute('x', String(x));
  n.setAttribute('y', String(y));
  n.setAttribute('width', String(w));
  n.setAttribute('height', String(h));
}

function pickOptics(options: CreateGlassOptions): Partial<LiquidGlassOptics> {
  const out: Partial<LiquidGlassOptics> = {};
  for (const k of OPTIC_KEYS) {
    const val = options[k];
    if (val !== undefined) {
      (out as Record<keyof LiquidGlassOptics, number | boolean>)[k] = val;
    }
  }
  return out;
}

let uid = 0;

export function createGlass(
  target: HTMLElement,
  options: CreateGlassOptions = {},
): LiquidGlassController {
  const base = `lg${++uid}`;
  const mode = options.mode ?? 'content';
  const fallback = options.fallback ?? 'blur(8px) saturate(1.8)';
  const p: LiquidGlassOptics = { ...LIQUID_GLASS_DEFAULTS, ...pickOptics(options) };
  const flags = {
    fit: Boolean(options.fit),
    clip: Boolean(options.clip),
    sync: Boolean(options.sync),
    hidden: Boolean(options.hidden),
  };
  const useBackdropURL = mode === 'backdrop' && engine === 'blink';
  const active = mode !== 'backdrop' || useBackdropURL;

  if (!active) {
    target.style.backdropFilter = fallback;
    target.style.setProperty('-webkit-backdrop-filter', fallback);
  }

  const filter = createSvgNode('filter', {
    filterUnits: 'objectBoundingBox',
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    primitiveUnits: 'objectBoundingBox',
    'color-interpolation-filters': 'sRGB',
  });
  if (active) {
    defsNode().appendChild(filter);
  }

  let graph: FilterGraph | null = null;
  let structure = '';
  let wanted = '';
  let requested = 0;
  let shown = { key: '', seq: -1 };
  let version = 0;
  let frame = 0;
  let settleTimers: ReturnType<typeof setTimeout>[] = [];
  let destroyed = false;
  let box = { width: target.offsetWidth, height: target.offsetHeight };

  function schedule(): void {
    if (flags.sync) {
      flush();
    } else if (!frame) {
      frame = requestAnimationFrame(flush);
    }
  }

  const observer = active
    ? new ResizeObserver(() => {
        box = { width: target.offsetWidth, height: target.offsetHeight };
        schedule();
      })
    : null;
  observer?.observe(target);

  function settle(): void {
    settleTimers.forEach(clearTimeout);
    settleTimers = [60, 250].map((ms) => setTimeout(schedule, ms));
  }

  function show(entry: MapCacheEntry, seq: number): boolean {
    if (seq <= shown.seq || !graph) return false;
    graph.image.setAttribute('href', entry.url);
    graph.image.setAttributeNS(XLINK_NS, 'xlink:href', entry.url);
    shown = { key: entry.key, seq };
    settle();
    return true;
  }

  function flush(): void {
    frame = 0;
    if (destroyed || !active) return;
    if (flags.hidden) {
      if (useBackdropURL) target.style.backdropFilter = '';
      else target.style.filter = '';
      if (flags.clip) target.style.clipPath = 'inset(50%)';
      return;
    }

    const W = box.width;
    const H = box.height;
    if (W < 1 || H < 1) return;

    if (flags.fit) {
      p.x = 0;
      p.y = 0;
      p.width = W;
      p.height = H;
    }
    if (p.width < 1 || p.height < 1) return;

    const s = `${p.chroma > 0}|${p.blur > 0}|${p.specular > 0}`;
    if (s !== structure) {
      graph = buildGraph(filter, p);
      structure = s;
      shown = { key: '', seq: -1 };
      wanted = '';
    }
    if (!graph) return;

    const dpr = window.devicePixelRatio || 1;
    const scale = p.mapScale > 0 ? p.mapScale : Math.min(dpr, 2);
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    const x = snap(p.x);
    const y = snap(p.y);
    const w = snap(p.width);
    const h = snap(p.height);

    const key = mapKeyOf(p, scale);
    if (wanted !== key) {
      wanted = key;
      const entry = lensMap(p, scale, key);
      const seq = ++requested;
      if (entry.decoded) {
        show(entry, seq);
      } else {
        void entry.ready.then(() => {
          if (!destroyed && show(entry, seq)) {
            schedule();
          }
        });
      }
    }

    if (flags.clip) {
      const r = Math.min(p.radius, w / 2, h / 2);
      target.style.clipPath = `inset(${y}px ${W - x - w}px ${H - y - h}px ${x}px round ${r}px)`;
    }
    if (!shown.key) return;

    for (const n of graph.lensRect) {
      setRect(n, x / W, y / H, w / W, h / H);
    }
    const { scale: k, kx, ky } = bendScale(p.refraction, W, H);
    const scales =
      graph.displace.length === 3 ? [k, k * (1 + p.chroma / 2), k * (1 + p.chroma)] : [k];
    graph.displace.forEach((n, i) => n.setAttribute('scale', String(scales[i])));
    if (graph.aspect) {
      graph.aspect.setAttribute(
        'values',
        `${kx} 0 0 0 ${(1 - kx) / 2}  0 ${ky} 0 0 ${(1 - ky) / 2}  0 0 1 0 0  0 0 0 1 0`,
      );
    }
    if (graph.blur) {
      graph.blur.setAttribute('stdDeviation', `${p.blur / W} ${p.blur / H}`);
      const pad = Math.ceil(p.refraction * (1 + p.chroma) + 3 * p.blur);
      setRect(graph.blur, (x - pad) / W, (y - pad) / H, (w + 2 * pad) / W, (h + 2 * pad) / H);
    }

    filter.id = `${base}-v${++version}`;
    const ref = `url(#${filter.id})`;
    if (useBackdropURL) {
      target.style.backdropFilter = ref;
    } else {
      target.style.filter = ref;
    }
  }

  schedule();

  return {
    update(next: CreateGlassOptions = {}) {
      const changes = pickOptics(next);
      const hidden = next.hidden === undefined ? flags.hidden : Boolean(next.hidden);
      const changedKeys = Object.keys(changes) as Array<keyof LiquidGlassOptics>;
      if (hidden === flags.hidden && changedKeys.every((k) => changes[k] === p[k])) {
        return;
      }
      Object.assign(p, changes);
      flags.hidden = hidden;
      schedule();
    },
    flush() {
      if (frame) cancelAnimationFrame(frame);
      flush();
    },
    get params() {
      return { ...p };
    },
    get filterId() {
      return filter.id;
    },
    destroy() {
      destroyed = true;
      if (frame) cancelAnimationFrame(frame);
      settleTimers.forEach(clearTimeout);
      observer?.disconnect();
      filter.remove();
      target.style.filter = '';
      target.style.backdropFilter = '';
      target.style.removeProperty('-webkit-backdrop-filter');
      if (flags.clip) target.style.clipPath = '';
    },
  };
}
