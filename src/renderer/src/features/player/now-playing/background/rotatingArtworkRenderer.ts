import { cubicBezier } from 'framer-motion';

import {
  compileProgram,
  createArtworkTexture,
  createTarget,
  loadArtwork,
  QUAD_VERTEX_SHADER,
  type ProgramInfo,
  type RenderTarget,
} from '@/features/player/now-playing/background/backgroundGl';

const FRAME_INTERVAL_MS = 42;
const MARGIN = 1.3;
const TRANSITION_MS = 1000;
const artworkEasing = cubicBezier(0, 0, 0.3, 1);

const COMPOSE_SHADER = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_artwork;
uniform sampler2D u_previous;
uniform float u_progress;
uniform vec2 u_size;
uniform float u_side;
uniform vec2 u_rotation[3];
uniform vec2 u_scrim;

vec2 inverseRotate(vec2 p, vec2 rotation) {
    return vec2(dot(p, rotation), dot(p, vec2(-rotation.y, rotation.x)));
}

bool inside(vec2 p) {
    return max(abs(p.x), abs(p.y)) <= 0.5 * u_side;
}

void main() {
    // 离屏纹理沿用封面向下的 Y 轴。按绘制顺序从顶层向下找可见像素。
    vec2 p = (v_uv - 0.5) * u_size;
    vec2 top = inverseRotate(p, u_rotation[2]) - vec2(-0.5, 0.7) * u_size;
    vec2 q = inverseRotate(top, u_rotation[2]);
    if (!inside(q)) q = inverseRotate(p + vec2(0.95, 0.7) * u_size, u_rotation[1]);
    if (!inside(q)) q = inverseRotate(p, u_rotation[0]);

    vec3 color = texture2D(u_artwork, q / u_side + 0.5).rgb;
    float gray = dot(color, vec3(0.213, 0.715, 0.072));
    color = clamp(mix(vec3(gray), color, 2.5), 0.0, 1.0);
    color = mix(color * (1.0 - u_scrim.x), vec3(1.0), u_scrim.y);
    if (u_progress < 1.0) color = mix(texture2D(u_previous, v_uv).rgb, color, u_progress);
    gl_FragColor = vec4(color, 1.0);
}
`;

const BLUR_SHADER = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_step;
uniform vec2 u_scale;

void main() {
    vec2 uv = (v_uv - 0.5) * u_scale + 0.5;
    // RenderScript 半径 25，sigma = 0.4 * radius + 0.6。每对相邻像素合并为一次采样。
    const float k = -0.5 / (10.6 * 10.6);
    vec3 sum = texture2D(u_texture, uv).rgb;
    float total = 1.0;
    for (int i = 1; i <= 25; i += 2) {
        float x = float(i);
        float a = exp(k * x * x);
        float b = i == 25 ? 0.0 : exp(k * (x + 1.0) * (x + 1.0));
        vec2 delta = u_step * (x + b / (a + b));
        sum += (texture2D(u_texture, uv + delta).rgb + texture2D(u_texture, uv - delta).rgb) * (a + b);
        total += 2.0 * (a + b);
    }
    gl_FragColor = vec4(sum / total, 1.0);
}
`;

export class RotatingArtworkRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGLRenderingContext;
  private readonly compose: ProgramInfo;
  private readonly blur: ProgramInfo;
  private readonly quadBuffer: WebGLBuffer;
  private readonly previous: WebGLTexture;
  private readonly artwork: WebGLTexture;
  private hasArtwork = false;
  private target: RenderTarget | null = null;
  private blurTarget: RenderTarget | null = null;
  private dark = false;
  private transitionElapsed = TRANSITION_MS;
  private animationFrame = 0;
  private lastFrame = 0;
  private elapsedTime = 0;
  private artworkRequest = 0;
  private active = true;
  private bufferReleased = false;
  private visible = !document.hidden;
  private disposed = false;
  private resizeTimer: number | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'low-power',
    });
    if (!gl) throw new Error('当前环境不支持 WebGL 背景');
    this.gl = gl;
    this.compose = compileProgram(
      gl,
      QUAD_VERTEX_SHADER,
      COMPOSE_SHADER,
      ['a_position'],
      [
        'u_artwork',
        'u_previous',
        'u_progress',
        'u_size',
        'u_side',
        'u_rotation[0]',
        'u_rotation[1]',
        'u_rotation[2]',
        'u_scrim',
      ],
    );
    this.blur = compileProgram(
      gl,
      QUAD_VERTEX_SHADER,
      BLUR_SHADER,
      ['a_position'],
      ['u_texture', 'u_step', 'u_scale'],
    );
    gl.useProgram(this.compose.program);
    gl.uniform1i(this.compose.uniforms.u_previous, 1);
    gl.activeTexture(gl.TEXTURE1);
    this.previous = createArtworkTexture(gl);
    gl.activeTexture(gl.TEXTURE0);
    this.artwork = createArtworkTexture(gl);
    const quad = gl.createBuffer();
    if (!quad) throw new Error('无法创建背景缓冲区');
    this.quadBuffer = quad;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    for (const program of [this.compose, this.blur]) {
      const position = program.attributes.a_position;
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    }
    this.resizeNow();
  }

  setDark(dark: boolean) {
    this.dark = dark;
    if (this.active && this.visible) this.renderFrame();
  }

  private deleteTargets() {
    for (const target of [this.target, this.blurTarget]) {
      if (!target) continue;
      this.gl.deleteFramebuffer(target.framebuffer);
      this.gl.deleteTexture(target.texture);
    }
    this.target = this.blurTarget = null;
  }

  resize() {
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      this.resizeNow();
    }, 120);
  }

  private resizeNow() {
    if (this.disposed || this.bufferReleased) return;
    const dpr = window.devicePixelRatio;
    const scale = dpr / (dpr * 160 >= 420 ? 24 : 16);
    const w = this.canvas.clientWidth * scale;
    const h = this.canvas.clientHeight * scale;
    const width = Math.max(1, Math.round(w * MARGIN));
    const height = Math.max(1, Math.round(h * MARGIN));
    const viewWidth = Math.max(1, Math.round(w));
    const viewHeight = Math.max(1, Math.round(h));
    if (this.target?.width !== width || this.target.height !== height) {
      this.deleteTargets();
      this.target = createTarget(this.gl, width, height);
      this.blurTarget = createTarget(this.gl, width, height);
    } else if (this.canvas.width === viewWidth && this.canvas.height === viewHeight) return;
    this.canvas.width = viewWidth;
    this.canvas.height = viewHeight;
    this.renderFrame();
    this.canvas.style.visibility = 'visible';
    this.requestFrame();
  }

  private renderFrame() {
    if (!this.target || !this.blurTarget) return;
    const gl = this.gl;
    const { width, height } = this.target;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.compose.program);
    const u = this.compose.uniforms;
    gl.uniform2f(u.u_size, width, height);
    gl.uniform1f(u.u_side, Math.round(Math.max(width, height) * MARGIN));
    gl.uniform2f(u.u_scrim, (this.dark ? 128 : 77) / 255, (this.dark ? 13 : 26) / 255);
    gl.uniform1f(u.u_progress, artworkEasing(this.transitionElapsed / TRANSITION_MS));
    const angle = this.elapsedTime * 2 * Math.PI;
    gl.uniform2f(u['u_rotation[0]'], Math.cos(angle / 120000), -Math.sin(angle / 120000));
    gl.uniform2f(u['u_rotation[1]'], Math.cos(angle / 90000), Math.sin(angle / 90000));
    gl.uniform2f(u['u_rotation[2]'], Math.cos(angle / 70000), Math.sin(angle / 70000));
    gl.bindTexture(gl.TEXTURE_2D, this.artwork);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.useProgram(this.blur.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurTarget.framebuffer);
    gl.bindTexture(gl.TEXTURE_2D, this.target.texture);
    gl.uniform2f(this.blur.uniforms.u_step, 1 / width, 0);
    gl.uniform2f(this.blur.uniforms.u_scale, 1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 最后一遍模糊同时裁掉外扩区域，并翻回 WebGL 屏幕坐标。
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindTexture(gl.TEXTURE_2D, this.blurTarget.texture);
    gl.uniform2f(this.blur.uniforms.u_step, 0, 1 / height);
    gl.uniform2f(
      this.blur.uniforms.u_scale,
      this.canvas.width / width,
      -this.canvas.height / height,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private draw = (time: number) => {
    this.animationFrame = 0;
    if (!this.active || !this.visible || this.disposed) return;
    const elapsed = time - this.lastFrame;
    if (elapsed < FRAME_INTERVAL_MS) {
      this.requestFrame();
      return;
    }
    const frameElapsed = Math.min(elapsed, 250);
    this.lastFrame = time;
    this.elapsedTime += frameElapsed;
    this.transitionElapsed = Math.min(TRANSITION_MS, this.transitionElapsed + frameElapsed);
    this.renderFrame();
    this.canvas.style.visibility = 'visible';
    this.requestFrame();
  };

  private requestFrame() {
    if (!this.animationFrame && this.active && this.visible && !this.disposed) {
      this.animationFrame = requestAnimationFrame(this.draw);
    }
  }

  private cancelFrame() {
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = 0;
  }

  setActive(active: boolean, releaseBuffer: boolean) {
    this.active = active;
    const wasBufferReleased = this.bufferReleased;
    this.bufferReleased = releaseBuffer;
    if (active) {
      this.lastFrame = performance.now();
      if (wasBufferReleased) this.resizeNow();
      this.requestFrame();
    } else {
      this.cancelFrame();
      if (releaseBuffer) {
        this.deleteTargets();
        this.canvas.width = 1;
        this.canvas.height = 1;
      }
    }
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) {
      this.lastFrame = performance.now();
      this.requestFrame();
    } else {
      this.cancelFrame();
    }
  }

  async setArtwork(src: string) {
    const request = ++this.artworkRequest;
    let artwork: ImageBitmap;
    try {
      artwork = await loadArtwork(src);
    } catch (error) {
      if (request === this.artworkRequest) console.error(error);
      return;
    }
    try {
      if (this.disposed || request !== this.artworkRequest) return;
      const gl = this.gl;
      // 保留当前合成结果，连续切歌也从正在显示的颜色开始过渡。
      if (this.hasArtwork && this.active && this.visible && this.target) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
        gl.activeTexture(gl.TEXTURE1);
        gl.copyTexImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          0,
          0,
          this.target.width,
          this.target.height,
          0,
        );
        gl.activeTexture(gl.TEXTURE0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.transitionElapsed = 0;
      } else {
        this.transitionElapsed = TRANSITION_MS;
      }
      gl.bindTexture(gl.TEXTURE_2D, this.artwork);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, artwork);
      this.hasArtwork = true;
      if (this.active && this.visible) this.renderFrame();
    } finally {
      artwork.close();
    }
  }

  dispose() {
    this.disposed = true;
    this.artworkRequest += 1;
    this.cancelFrame();
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.deleteTargets();
    this.gl.deleteTexture(this.artwork);
    this.gl.deleteTexture(this.previous);
    this.gl.deleteBuffer(this.quadBuffer);
    this.gl.deleteProgram(this.compose.program);
    this.gl.deleteProgram(this.blur.program);
  }
}
