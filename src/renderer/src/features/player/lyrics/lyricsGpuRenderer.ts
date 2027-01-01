import { lineLiftReleaseMs } from '@/features/player/lyrics/constants';
import { getAnimatedLyricsRowVisualStyle } from '@/features/player/lyrics/animatedLyricsMotion';
import type { LyricsFrameScheduler } from '@/features/player/lyrics/lyricsFrameScheduler';
import type { MountedLyricsRow } from '@/features/player/lyrics/useAnimatedLyricsAnimator';

/**
 * Draws settled, inactive animated-lyrics rows with WebGL.
 *
 * Each such row is rasterized once from its own DOM into a texture, together with a few
 * pre-blurred copies at the row-blur steps. A frame then costs one textured quad per row:
 * position and scale come from the animator's springs, and the CSS blur/opacity transitions are
 * reproduced by cross-fading between adjacent blur steps. Rows that are live (active, karaoke,
 * just released, hovered or focused) stay on the DOM path, so karaoke and interaction are
 * unchanged; a canvas-drawn row keeps its DOM for layout, input and accessibility, only hidden.
 */

const ROW_ATTRIBUTE = 'data-lyrics-gpu';
// Longest DOM transition a released row can still be running: its lifted words sinking back.
const LIVE_HOLD_MS = lineLiftReleaseMs;
// A mutated or resized row is rasterized only once its own transitions have settled.
const SETTLE_MS = 600;
// A commit (line change, rows mounting) fills its own frames; rasterizing a row waits this long.
const COMMIT_QUIET_MS = 250;
// Room around the row box for the widest blur (3σ of 5.4px) and glyph overflow, in CSS px.
const RASTER_PAD = 24;
// DOM/canvas cross-fade, both ways; keep in sync with the row-shell child opacity transition.
const HANDOFF_MS = 250;
// Glyph offset, in CSS px, past which a text run restarts at the DOM position.
const RUN_DRIFT_PX = 0.25;
// Matches `.animated-lyrics-row-shell` (filter) and `[data-animated-lyrics-scale]` (opacity).
const BLUR_TRANSITION_MS = 380;
const OPACITY_TRANSITION_MS = 350;

export interface LyricsGpuContext {
  /** Layout tops of the display items; the row shells are positioned at these. */
  itemTops: readonly number[];
  variant: 'side' | 'narrow';
  /** Rows whose DOM must stay visible: active, karaoke or seek-exiting. */
  isLive: (index: number) => boolean;
  /** Lyric lines; interludes keep their DOM animation. */
  isEligible: (index: number) => boolean;
  /**
   * Everything besides size that changes a row's resting text; a change re-rasterizes every row.
   * Row content is otherwise fixed: the panel remounts for new lyrics, and the static/karaoke
   * swap of a row lays out and paints its resting state identically.
   */
  appearanceKey: string;
}

interface RowRaster {
  /** Sharp texture first, then one per blur step. */
  textures: WebGLTexture[];
  blurs: number[];
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  originX: number;
  originY: number;
  empty: boolean;
}

interface RasterJob {
  row: GpuRow;
  key: string;
  startedAt: number;
  dpr: number;
  raster: RowRaster;
}

interface GpuRow {
  blur: Transition;
  opacity: Transition;
  live: boolean;
  liveUntil: number;
  dirtyAt: number;
  observedSize: string;
  raster: RowRaster | null;
  rasterKey: string;
  drawn: boolean;
  /** Canvas share of the cross-fade when `drawn` last flipped, and when that was. */
  handoffFrom: number;
  handoffAt: number;
  scaleElement: HTMLElement | null;
  seen: number;
}

/** CSS `ease-out`, cubic-bezier(0, 0, 0.58, 1). */
function easeOut(progress: number) {
  let t = progress;
  for (let step = 0; step < 6; step++) {
    const x = 3 * (1 - t) * t * t * 0.58 + t * t * t - progress;
    const dx = 6 * (1 - t) * t * 0.58 - 3 * t * t * 0.58 + 3 * t * t;
    if (Math.abs(x) < 1e-5 || dx === 0) break;
    t = Math.min(1, Math.max(0, t - x / dx));
  }
  return 3 * (1 - t) * t * t + t * t * t;
}

/** Mirrors a CSS transition: retargeting starts from the current value. */
class Transition {
  private from: number;
  private to: number;
  private start = -Infinity;
  private readonly duration: number;

  constructor(value: number, duration: number) {
    this.from = value;
    this.to = value;
    this.duration = duration;
  }

  retarget(target: number, now: number) {
    if (target === this.to) return;
    this.from = this.value(now);
    this.to = target;
    this.start = now;
  }

  value(now: number) {
    const progress = (now - this.start) / this.duration;
    return progress >= 1 ? this.to : this.from + (this.to - this.from) * easeOut(progress);
  }

  running(now: number) {
    return now - this.start < this.duration;
  }
}

/** The canvas share of the DOM/canvas cross-fade; like the CSS transition, it reverses in place. */
function handoffLevel(row: GpuRow, now: number) {
  const step = (now - row.handoffAt) / HANDOFF_MS;
  return row.drawn ? Math.min(1, row.handoffFrom + step) : Math.max(0, row.handoffFrom - step);
}

const parseBlur = (filter: string | null) => {
  const match = filter && /blur\(([\d.]+)px\)/.exec(filter);
  return match ? Number(match[1]) : 0;
};

const parseOpacity = (opacity: string | null) => (opacity === null ? 1 : Number(opacity));

/** The blur radii an inactive row can rest at, for the pre-blurred texture steps. */
function restingBlurs(variant: 'side' | 'narrow') {
  const blurs = new Set<number>();
  for (let distance = 1; distance <= 16; distance++) {
    const { filter } = getAnimatedLyricsRowVisualStyle({
      distanceFromActive: distance,
      isActive: false,
      isUserScrolling: false,
      pausedScroll: false,
      variant,
    });
    blurs.add(parseBlur(filter));
  }
  return [...blurs].filter((blur) => blur > 0).sort((a, b) => a - b);
}

const VERTEX_SHADER = `#version 300 es
in vec2 aUnit;
uniform vec4 uRect;
uniform vec2 uSize;
out vec2 vUv;
void main() {
  vec2 position = uRect.xy + aUnit * uRect.zw;
  vUv = aUnit;
  vec2 clip = position / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform float uMix;
uniform float uAlpha;
out vec4 outColor;
void main() {
  outColor = mix(texture(uFrom, vUv), texture(uTo, vUv), uMix) * uAlpha;
}`;

const BLUR_VERTEX_SHADER = `#version 300 es
in vec2 aUnit;
out vec2 vUv;
void main() {
  vUv = aUnit;
  gl_Position = vec4(aUnit * 2.0 - 1.0, 0.0, 1.0);
}`;

// One axis of a Gaussian cut at 3σ. Linear filtering reads two texels per sample.
const BLUR_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uSigma;
out vec4 outColor;
float weight(float offset) {
  return exp(-0.5 * offset * offset / (uSigma * uSigma));
}
void main() {
  vec4 sum = texture(uSource, vUv);
  float total = 1.0;
  for (float offset = 1.0; offset <= 3.0 * uSigma; offset += 2.0) {
    float near = weight(offset);
    float far = weight(offset + 1.0);
    float pair = near + far;
    vec2 shift = uTexel * (offset + far / pair);
    sum += (texture(uSource, vUv + shift) + texture(uSource, vUv - shift)) * pair;
    total += 2.0 * pair;
  }
  outColor = sum / total;
}`;

interface GlResources {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  blurProgram: WebGLProgram;
  framebuffer: WebGLFramebuffer;
  buffer: WebGLBuffer;
  rect: WebGLUniformLocation;
  size: WebGLUniformLocation;
  mix: WebGLUniformLocation;
  alpha: WebGLUniformLocation;
  blurTexel: WebGLUniformLocation;
  blurSigma: WebGLUniformLocation;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('无法创建歌词着色器');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
    throw new Error(`歌词着色器编译失败：${gl.getShaderInfoLog(shader)}`);
  return shader;
}

function link(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string) {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
  // Both programs draw the same unit quad.
  gl.bindAttribLocation(program, 0, 'aUnit');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(`歌词着色器链接失败：${gl.getProgramInfoLog(program)}`);
  return program;
}

function createResources(gl: WebGL2RenderingContext): GlResources {
  const program = link(gl, VERTEX_SHADER, FRAGMENT_SHADER);
  const blurProgram = link(gl, BLUR_VERTEX_SHADER, BLUR_FRAGMENT_SHADER);
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(gl.getUniformLocation(program, 'uFrom'), 0);
  gl.uniform1i(gl.getUniformLocation(program, 'uTo'), 1);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.clearColor(0, 0, 0, 0);

  const uniform = (name: string, owner = program) => {
    const location = gl.getUniformLocation(owner, name);
    if (!location) throw new Error(`歌词着色器缺少 ${name}`);
    return location;
  };
  return {
    gl,
    program,
    blurProgram,
    framebuffer: gl.createFramebuffer(),
    buffer,
    rect: uniform('uRect'),
    size: uniform('uSize'),
    mix: uniform('uMix'),
    alpha: uniform('uAlpha'),
    blurTexel: uniform('uTexel', blurProgram),
    blurSigma: uniform('uSigma', blurProgram),
  };
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Paints the row's text nodes as the DOM lays them out, relative to the unscaled scale box. */
function paintRowText(
  context: CanvasRenderingContext2D,
  scaleElement: HTMLElement,
  box: DOMRect,
  scale: number,
) {
  const range = document.createRange();
  const opacities = new Map<Element, number>();
  // The row opacity on the scale element is applied when drawing; the layer around it hides
  // background vocals.
  const opacityOf = (element: Element): number => {
    if (element === scaleElement)
      return Number(getComputedStyle(scaleElement.parentElement!).opacity);
    const cached = opacities.get(element);
    if (cached !== undefined) return cached;
    const style = getComputedStyle(element);
    let own = Number(style.opacity);
    // A word left partly sung keeps its fill mask, which is evenly at the resting level by now.
    if (style.maskImage !== 'none') own *= Number(style.getPropertyValue('--kw-tail'));
    const value = own * (element.parentElement ? opacityOf(element.parentElement) : 1);
    opacities.set(element, value);
    return value;
  };

  let empty = true;
  const paintRun = (text: string, rect: DOMRect) => {
    const metrics = context.measureText(text);
    const ascent = metrics.fontBoundingBoxAscent;
    const contentHeight = ascent + metrics.fontBoundingBoxDescent;
    const x = (rect.left - box.left) / scale;
    const y = (rect.top - box.top) / scale;
    context.fillText(text, x, y + (rect.height / scale - contentHeight) / 2 + ascent);
    empty = false;
  };

  const walker = document.createTreeWalker(scaleElement, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const element = node.parentElement;
    if (!element || !node.data.trim()) continue;
    const alpha = opacityOf(element);
    if (alpha <= 0.002) continue;
    const style = getComputedStyle(element);
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.fontKerning = style.fontKerning === 'none' ? 'none' : 'normal';
    context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
    context.fillStyle = style.color;
    context.globalAlpha = alpha;

    // Drawn in runs, each at its first grapheme's DOM box. A run also ends where canvas shaping
    // drifts from the DOM layout (collapsed whitespace, CJK/Latin autospace, punctuation trim),
    // which would otherwise shift the following glyphs at the DOM-to-canvas handoff.
    let run = '';
    let runRect: DOMRect | null = null;
    let offset = 0;
    for (const { segment } of graphemes.segment(node.data)) {
      range.setStart(node, offset);
      range.setEnd(node, offset + segment.length);
      offset += segment.length;
      const rect = range.getClientRects()[0];
      if (!rect) continue;
      if (
        runRect &&
        Math.abs(rect.top - runRect.top) < 1 &&
        Math.abs(runRect.left + context.measureText(run).width * scale - rect.left) <
          RUN_DRIFT_PX * scale
      ) {
        run += segment;
        continue;
      }
      if (runRect && run.trim()) paintRun(run, runRect);
      run = segment;
      runRect = rect;
    }
    if (runRect && run.trim()) paintRun(run, runRect);
  }
  return empty;
}

export class LyricsGpuRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly scheduler: LyricsFrameScheduler;
  private readonly forEachRow: (callback: (row: MountedLyricsRow) => void) => void;
  private readonly unsubscribeScroll: () => void;
  private resources: GlResources | null;
  private context: LyricsGpuContext;
  private readonly rows = new Map<HTMLElement, GpuRow>();
  private readonly elementsByScale = new Map<Element, HTMLElement>();
  private readonly resizeObserver: ResizeObserver;
  private readonly canvasObserver: ResizeObserver;
  private blurSteps: number[];
  private epoch = 0;
  private frame = 0;
  private woken = false;
  private unsubscribeFrame: (() => void) | null = null;
  private readonly interacting: Record<'hover' | 'focus', HTMLElement | null> = {
    hover: null,
    focus: null,
  };
  // The row being rasterized: one texture per frame.
  private job: RasterJob | null = null;
  private committedAt = -Infinity;
  private canvasSize = { width: 0, height: 0, dpr: 1 };
  // Reading the canvas box each frame would force style recalc whenever a frame dirtied styles.
  private canvasBox = { width: 0, height: 0 };
  // A CPU-backed scratch canvas: a new or GPU-backed one costs a synchronous GPU round trip.
  private readonly scratch: CanvasRenderingContext2D;

  constructor(
    canvas: HTMLCanvasElement,
    scheduler: LyricsFrameScheduler,
    forEachRow: (callback: (row: MountedLyricsRow) => void) => void,
    subscribeScroll: (listener: () => void) => () => void,
    context: LyricsGpuContext,
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error('WebGL2 不可用');
    const scratch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!scratch) throw new Error('Canvas 2D 不可用');
    this.scratch = scratch;
    this.canvas = canvas;
    this.scheduler = scheduler;
    this.forEachRow = forEachRow;
    this.context = context;
    this.blurSteps = restingBlurs(context.variant);
    this.resources = createResources(gl);

    this.resizeObserver = new ResizeObserver((entries) => {
      entries.forEach(({ target, contentRect }) => {
        const row = this.rowOfScale(target);
        if (!row) return;
        const size = `${contentRect.width}x${contentRect.height}`;
        // The first observation only records the mounted size.
        if (row.observedSize && row.observedSize !== size) this.markDirty(row);
        row.observedSize = size;
      });
    });
    this.canvasObserver = new ResizeObserver(([entry]) => {
      this.canvasBox = { width: entry.contentRect.width, height: entry.contentRect.height };
      this.wake();
    });
    this.canvasObserver.observe(canvas);
    canvas.addEventListener('webglcontextlost', this.handleContextLost);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
    document.fonts.addEventListener('loadingdone', this.invalidateAll);
    this.unsubscribeScroll = subscribeScroll(this.wake);
    this.wake();
  }

  setContext(context: LyricsGpuContext) {
    if (context.variant !== this.context.variant) this.blurSteps = restingBlurs(context.variant);
    if (
      context.variant !== this.context.variant ||
      context.appearanceKey !== this.context.appearanceKey
    ) {
      this.epoch++;
      // Annotation toggles animate; capture rows once their DOM has settled.
      const now = performance.now();
      this.rows.forEach((row) => (row.dirtyAt = now));
    }
    this.context = context;
    this.committedAt = performance.now();
    this.wake();
  }

  /** Hovered and focused rows are shown by their DOM, which owns those states. */
  setInteracting(kind: 'hover' | 'focus', element: HTMLElement | null) {
    if (element === this.interacting[kind]) return;
    this.interacting[kind] = element;
    this.wake();
  }

  dispose() {
    this.unsubscribeFrame?.();
    this.unsubscribeFrame = null;
    this.unsubscribeScroll();
    this.resizeObserver.disconnect();
    this.canvasObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    document.fonts.removeEventListener('loadingdone', this.invalidateAll);
    this.dropJob();
    this.rows.forEach((row, element) => {
      element.removeAttribute(ROW_ATTRIBUTE);
      this.releaseRaster(row);
    });
    this.rows.clear();
    this.elementsByScale.clear();
    // StrictMode replays the effect on the same canvas, so the context must survive: losing it
    // here would hand the next renderer a dead context, shown as the broken-canvas placeholder.
    if (this.resources) {
      const { gl, program, blurProgram, framebuffer, buffer } = this.resources;
      gl.deleteBuffer(buffer);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteProgram(program);
      gl.deleteProgram(blurProgram);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    this.resources = null;
  }

  readonly wake = () => {
    this.woken = true;
    this.unsubscribeFrame ??= this.scheduler.subscribe('paint', this.paint);
  };

  private readonly invalidateAll = () => {
    this.epoch++;
    this.wake();
  };

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault();
    this.resources = null;
    this.job = null;
    // Textures died with the context; every row falls back to its DOM until restored.
    this.rows.forEach((row, element) => {
      row.raster = null;
      row.drawn = false;
      element.removeAttribute(ROW_ATTRIBUTE);
    });
  };

  private readonly handleContextRestored = () => {
    const gl = this.canvas.getContext('webgl2');
    if (!gl) return;
    this.resources = createResources(gl);
    this.canvasSize = { width: 0, height: 0, dpr: 1 };
    this.invalidateAll();
  };

  private rowOfScale(scaleElement: Element) {
    const element = this.elementsByScale.get(scaleElement);
    return element ? this.rows.get(element) : undefined;
  }

  private markDirty(row: GpuRow) {
    row.rasterKey = '';
    row.dirtyAt = performance.now();
    this.wake();
  }

  private releaseRaster(row: GpuRow) {
    if (row.raster && this.resources)
      row.raster.textures.forEach((texture) => this.resources?.gl.deleteTexture(texture));
    row.raster = null;
  }

  private track(mounted: MountedLyricsRow, now: number) {
    let row = this.rows.get(mounted.element);
    if (!row) {
      // A freshly mounted row starts at its target, as its CSS does.
      row = {
        blur: new Transition(parseBlur(mounted.filter), BLUR_TRANSITION_MS),
        opacity: new Transition(parseOpacity(mounted.opacity), OPACITY_TRANSITION_MS),
        live: false,
        liveUntil: -Infinity,
        dirtyAt: -Infinity,
        observedSize: '',
        raster: null,
        rasterKey: '',
        drawn: false,
        handoffFrom: 0,
        handoffAt: -Infinity,
        scaleElement: null,
        seen: 0,
      };
      this.rows.set(mounted.element, row);
    }
    if (row.scaleElement !== mounted.scaleElement) {
      if (row.scaleElement) {
        this.resizeObserver.unobserve(row.scaleElement);
        this.elementsByScale.delete(row.scaleElement);
      }
      row.scaleElement = mounted.scaleElement;
      row.rasterKey = '';
      if (mounted.scaleElement) {
        this.elementsByScale.set(mounted.scaleElement, mounted.element);
        this.resizeObserver.observe(mounted.scaleElement);
      }
    }
    row.blur.retarget(parseBlur(mounted.filter), now);
    row.opacity.retarget(parseOpacity(mounted.opacity), now);
    row.seen = this.frame;
    return row;
  }

  private createTexture(gl: WebGL2RenderingContext) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private upload(gl: WebGL2RenderingContext, source: HTMLCanvasElement) {
    const texture = this.createTexture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return texture;
  }

  /** Blurs `source` along one axis, by the current σ in its pixels, into a new texture. */
  private blurAxis(
    resources: GlResources,
    source: WebGLTexture,
    width: number,
    height: number,
    texelX: number,
    texelY: number,
  ) {
    const { gl } = resources;
    const target = this.createTexture(gl);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.viewport(0, 0, width, height);
    gl.uniform2f(resources.blurTexel, texelX, texelY);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return target;
  }

  private dropJob() {
    const job = this.job;
    this.job = null;
    if (job && this.resources)
      job.raster.textures.forEach((texture) => this.resources?.gl.deleteTexture(texture));
  }

  /** Paints the row's text into the sharp scratch canvas and uploads it; blur steps follow. */
  private startRaster(
    gl: WebGL2RenderingContext,
    row: GpuRow,
    key: string,
    element: HTMLElement,
    scaleElement: HTMLElement,
    dpr: number,
    now: number,
  ) {
    const width = scaleElement.offsetWidth;
    const height = scaleElement.offsetHeight;
    const shellBox = element.getBoundingClientRect();
    const box = scaleElement.getBoundingClientRect();
    // Ancestor scale (panel reveal) and the row's own spring scale, from the rendered boxes.
    const ancestorScale = element.offsetWidth ? shellBox.width / element.offsetWidth : 1;
    const ownScale = width ? box.width / (width * ancestorScale) : 1;
    const [originX, originY] = getComputedStyle(scaleElement)
      .transformOrigin.split(' ')
      .map((value) => Number.parseFloat(value));

    const context = this.scratch;
    const sharp = context.canvas;
    // Resizing also clears the canvas and resets its state.
    sharp.width = Math.ceil((width + RASTER_PAD * 2) * dpr);
    sharp.height = Math.ceil((height + RASTER_PAD * 2) * dpr);
    context.setTransform(dpr, 0, 0, dpr, RASTER_PAD * dpr, RASTER_PAD * dpr);
    context.textBaseline = 'alphabetic';
    const empty = paintRowText(context, scaleElement, box, ancestorScale * ownScale);

    this.job = {
      row,
      key,
      startedAt: now,
      dpr,
      raster: {
        textures: empty ? [] : [this.upload(gl, sharp)],
        blurs: [0, ...this.blurSteps],
        width,
        height,
        offsetX: (box.left - shellBox.left) / ancestorScale - (1 - ownScale) * originX,
        offsetY: (box.top - shellBox.top) / ancestorScale - (1 - ownScale) * originY,
        originX,
        originY,
        empty,
      },
    };
    this.finishJobIfComplete();
  }

  /** Blurs the job's sharp texture into its next blur step. */
  private continueRaster(resources: GlResources, job: RasterJob) {
    const { gl } = resources;
    const { textures, blurs } = job.raster;
    const { width, height } = this.scratch.canvas;
    const sigma = blurs[textures.length] * job.dpr;
    // Blurred copies need far fewer pixels; keep at least ~2.5 device px of σ per texel.
    const reduction = Math.min(1, Math.max(0.25, 2.5 / sigma));
    const blurredWidth = Math.max(1, Math.round(width * reduction));
    const blurredHeight = Math.max(1, Math.round(height * reduction));

    gl.useProgram(resources.blurProgram);
    gl.uniform1f(resources.blurSigma, sigma);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resources.framebuffer);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    // Each pass reduces only the axis it blurs, so nothing is sampled below its detail.
    const across = this.blurAxis(resources, textures[0], blurredWidth, height, 1 / width, 0);
    textures.push(this.blurAxis(resources, across, blurredWidth, blurredHeight, 0, 1 / height));
    gl.deleteTexture(across);
    gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(resources.program);
    this.finishJobIfComplete();
  }

  private finishJobIfComplete() {
    const job = this.job;
    if (!job || (!job.raster.empty && job.raster.textures.length < job.raster.blurs.length)) return;
    this.job = null;
    this.releaseRaster(job.row);
    job.row.raster = job.raster;
    job.row.rasterKey = job.key;
  }

  private syncCanvasSize(resources: GlResources) {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.canvasBox;
    const size = this.canvasSize;
    if (size.width !== width || size.height !== height || size.dpr !== dpr) {
      if (size.dpr !== dpr) this.epoch++;
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvasSize = { width, height, dpr };
    }
    resources.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    resources.gl.uniform2f(resources.size, width, height);
    return dpr;
  }

  private draw(resources: GlResources, row: GpuRow, mounted: MountedLyricsRow, now: number) {
    const raster = row.raster;
    if (!raster || raster.empty) return;
    // Cross-fades against the row's DOM in both directions: the two paths differ at glyph edges,
    // in scaling and in blur, which a hard switch (e.g. on hover) shows as a jump.
    const alpha = row.opacity.value(now) * handoffLevel(row, now);
    if (alpha <= 0.002) return;
    const top = (this.context.itemTops[mounted.index] ?? 0) + mounted.y;
    const scale = mounted.scale;
    const x = raster.offsetX + raster.originX + scale * (-RASTER_PAD - raster.originX);
    const y = top + raster.offsetY + raster.originY + scale * (-RASTER_PAD - raster.originY);
    const width = (raster.width + RASTER_PAD * 2) * scale;
    const height = (raster.height + RASTER_PAD * 2) * scale;
    if (y > this.canvasSize.height || y + height < 0) return;

    const blur = row.blur.value(now);
    const { blurs, textures } = raster;
    let step = 0;
    while (step < blurs.length - 2 && blur >= blurs[step + 1]) step++;
    const mix =
      step + 1 < blurs.length
        ? Math.min(1, Math.max(0, (blur - blurs[step]) / (blurs[step + 1] - blurs[step])))
        : 0;
    const { gl } = resources;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, textures[step]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, textures[Math.min(step + 1, textures.length - 1)]);
    gl.uniform4f(resources.rect, x, y, width, height);
    gl.uniform1f(resources.mix, mix);
    gl.uniform1f(resources.alpha, alpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private readonly paint = (now: number) => {
    const woken = this.woken;
    this.woken = false;
    const resources = this.resources;
    if (!resources) {
      this.unsubscribeFrame?.();
      this.unsubscribeFrame = null;
      return;
    }
    const dpr = this.syncCanvasSize(resources);
    resources.gl.clear(resources.gl.COLOR_BUFFER_BIT);
    this.frame++;
    let busy = false;
    const key = `${this.epoch}`;
    const job = this.job;
    if (job && (job.key !== key || job.row.dirtyAt > job.startedAt)) this.dropJob();
    // At most one texture per frame. Rows may still be moving: with quick lines they never rest
    // before the next change. Only painting a row's text costs main-thread time, so that part
    // stays clear of commits.
    let canStartRaster = !this.job && now - this.committedAt >= COMMIT_QUIET_MS;
    if (this.job) this.continueRaster(resources, this.job);
    const context = this.context;
    const { hover, focus } = this.interacting;

    this.forEachRow((mounted) => {
      const row = this.track(mounted, now);
      const { element, scaleElement } = mounted;
      const live = context.isLive(mounted.index);
      // The hold starts when the row is released: painting may have been idle for the whole
      // time the row was active, and its fill fade-out only begins at release.
      if (row.live && !live) row.liveUntil = now + LIVE_HOLD_MS;
      row.live = live;
      const wantsCanvas =
        scaleElement !== null &&
        context.isEligible(mounted.index) &&
        !live &&
        now >= row.liveUntil &&
        element !== hover &&
        element !== focus;

      if (wantsCanvas && row.rasterKey !== key) {
        if (canStartRaster && now - row.dirtyAt >= SETTLE_MS) {
          canStartRaster = false;
          this.startRaster(resources.gl, row, key, element, scaleElement, dpr, now);
        }
        if (row.rasterKey !== key) busy = true;
      }
      const current = row.rasterKey === key && row.raster !== null;
      const drawn = wantsCanvas && current;
      if (drawn !== row.drawn) {
        row.handoffFrom = handoffLevel(row, now);
        row.handoffAt = now;
        row.drawn = drawn;
        element.toggleAttribute(ROW_ATTRIBUTE, drawn);
      }
      // A released or outdated row keeps fading out on the canvas while its DOM fades back in.
      this.draw(resources, row, mounted, now);
      // A live row is drawn by its DOM; only its pending release needs further frames.
      if (
        row.blur.running(now) ||
        row.opacity.running(now) ||
        (!live && now < row.liveUntil) ||
        now - row.handoffAt < HANDOFF_MS
      )
        busy = true;
    });

    this.rows.forEach((row, element) => {
      if (row.seen === this.frame) return;
      if (row.scaleElement) {
        this.resizeObserver.unobserve(row.scaleElement);
        this.elementsByScale.delete(row.scaleElement);
      }
      if (this.job?.row === row) this.dropJob();
      this.releaseRaster(row);
      this.rows.delete(element);
    });

    if (!busy && !woken) {
      this.unsubscribeFrame?.();
      this.unsubscribeFrame = null;
    }
  };
}
