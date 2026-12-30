import { cubicBezier } from 'framer-motion';
import type { RefObject } from 'react';

import {
  AudioResponse,
  SILENT_PULSE_FRAME,
  type PulseFrame,
} from '@/features/player/now-playing/background/audioResponse';
import {
  createPinchGeometry,
  PINCH_VERTEX_FLOATS,
} from '@/features/player/now-playing/background/pinchMesh';

const RENDER_SCALE = 0.75;
const ROTATION_PERIOD_MS = 240_000;
const TRANSITION_MS = 800;
// 网格在两种形状间往复一次约 44 秒。
const WARP_PERIOD_MS = 7000;
// 离屏画面长边的像素数，短边随窗口比例变化。
const MATERIAL_SIZE = 128;
// 深色模式把封面压得更暗，暗部随后同样抬起，不会发黑。
const LIGHT_EXPOSURE = 0.65;
const DARK_EXPOSURE = 0.5;
const ARTWORK_TEXTURE_SIZE = 128;

const MESH_VERTEX_SHADER = `
precision highp float;
attribute vec2 a_from;
attribute vec2 a_to;
attribute vec2 a_uv;
varying vec2 v_uv;
uniform float u_warp;
void main() {
    v_uv = a_uv;
    gl_Position = vec4(mix(a_from, a_to, u_warp), 0.0, 1.0);
}
`;

const MESH_FRAGMENT_SHADER = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_texture;
uniform float u_alpha;

const float INV_255 = 1.0 / 255.0;
const float HALF_INV_255 = 0.5 / 255.0;

float gradientNoise(vec2 coordinate) {
    return fract(52.9829189 * fract(dot(coordinate, vec2(0.06711056, 0.00583715))));
}

vec3 soften(vec3 color) {
    // 将归一化采样位置换算到 32 级色阶的中心。
    color = clamp((color * 32.0 - 0.5) / 31.0, 0.0, 1.0);
    bool red = color.r > color.b;
    float other = min(color.r, color.b);
    float low = min(color.g, other);
    float span = max(color.r, color.b) - low;

    // 越靠近纯红或纯蓝，压制越强。向绿色和品红方向分别淡出。
    float distanceFromPrimary = abs(color.g - other) / max(span, 0.0001);
    float cutoff = red ? (color.g > other ? 0.760 : 0.744)
                       : (color.g > other ? 0.750 : 0.767);
    float weight = clamp(2.0 * (cutoff - distanceFromPrimary), 0.0, 1.0);
    float lift = red ? 0.059 : 0.037;
    float compression = red ? 0.365 : 0.327;
    return color + weight * (lift * span - compression * (color - low));
}

void main() {
    // 先抬起暗部，让深色封面也留有层次。
    vec3 color = soften(mix(texture2D(u_texture, v_uv).rgb, vec3(1.0), 0.1));

    float dither = INV_255 * gradientNoise(gl_FragCoord.xy) - HALF_INV_255;
    color += vec3(dither);

    gl_FragColor = vec4(color, u_alpha);
}
`;

const QUAD_VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    v_uv = a_position * 0.5 + 0.5;
}
`;

const MATERIAL_FRAGMENT_SHADER = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_texture;
uniform vec4 u_rotation01;
uniform vec2 u_rotation2;
uniform vec2 u_viewScale;
uniform float u_pulseScale;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_saturation;
vec2 inverseRotate(vec2 p, vec2 rotation) {
    return vec2(rotation.x * p.x + rotation.y * p.y,
        -rotation.y * p.x + rotation.x * p.y);
}
// 压暗后提高饱和度，模糊把颜色混在一起时才不会发灰。
vec3 grade(vec3 color) {
    color = (color - 0.5) * u_contrast + 0.5;
    return mix(vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), color, u_saturation);
}
vec3 layer(vec3 under, vec2 p, vec2 offset, float size, vec2 rotation, float index) {
    vec2 uv = inverseRotate((p - offset) / size, rotation) * 0.5 + 0.5;
    float coverage = step(0.0, uv.x) * step(uv.x, 1.0)
        * step(0.0, uv.y) * step(uv.y, 1.0);
    vec3 sampleColor = texture2D(u_texture, clamp(uv, 0.0, 1.0)).rgb;
    return mix(under, sampleColor * (u_exposure - 0.0075 * index), coverage);
}
void main() {
    // The fill underneath stays fixed; the rotating layers expand together from the center.
    vec2 p = (v_uv * 2.0 - 1.0) * u_viewScale;
    vec3 color = texture2D(u_texture, p * 0.5 + 0.5).rgb * u_exposure;
    p /= u_pulseScale;
    color = layer(color, p, vec2(0.0), 1.4, u_rotation01.xy, 0.0);
    color = layer(color, p, vec2(-0.25, 0.15), 0.7, u_rotation01.zw, 1.0);
    color = layer(color, inverseRotate(p, u_rotation01.xy), vec2(0.7), 0.7, u_rotation2, 2.0);
    gl_FragColor = vec4(grade(color), 1.0);
}
`;

const BLUR_FRAGMENT_SHADER = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_direction;
uniform vec2 u_size;
// 一次线性采样合并两个像素。跨过边界时，仅保留画面内那个像素的权重。
vec4 tap(vec2 uv, float weight) {
    vec2 edge = min(uv, 1.0 - uv) * u_size;
    float coverage = clamp(min(edge.x, edge.y) + 0.5, 0.0, 1.0);
    return vec4(texture2D(u_texture, uv).rgb, 1.0) * (weight * coverage);
}
vec4 taps(float offset, float weight) {
    return tap(v_uv + u_direction * offset, weight) + tap(v_uv - u_direction * offset, weight);
}
void main() {
    // Gaussian (sigma 10, radius 24), pairing adjacent texels with linear filtering.
    vec4 sum = vec4(texture2D(u_texture, v_uv).rgb, 1.0) * 0.04047074;
    sum += taps(1.496250, 0.07993826);
    sum += taps(3.491251, 0.07604913);
    sum += taps(5.486253, 0.06951931);
    sum += taps(7.481259, 0.06106442);
    sum += taps(9.476268, 0.05153979);
    sum += taps(11.471282, 0.04179926);
    sum += taps(13.466301, 0.03257362);
    sum += taps(15.461327, 0.02439130);
    sum += taps(17.456361, 0.01754992);
    sum += taps(19.451404, 0.01213352);
    sum += taps(21.446456, 0.00806064);
    sum += taps(23.441519, 0.00514545);
    gl_FragColor = vec4(sum.rgb / sum.a, 1.0);
}
`;

interface ProgramInfo {
  program: WebGLProgram;
  attributes: Record<string, number>;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface RenderTarget {
  width: number;
  height: number;
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
}

interface PinchBuffers {
  vertexBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  indexCount: number;
}

interface ArtworkState {
  texture: WebGLTexture;
  alpha: number;
  portraitPinch: PinchBuffers;
  landscapePinch: PinchBuffers;
}

// 换封面时新背景先快速盖上大半（约 0.45s 达 85%），再平缓收尾。
const artworkEasing = cubicBezier(0, 0, 0.3, 1);

function compileProgram(
  gl: WebGLRenderingContext,
  vertexSource: string,
  fragmentSource: string,
  attributeNames: string[],
  uniformNames: string[],
): ProgramInfo {
  const compileShader = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('无法创建背景着色器');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`背景着色器编译失败：${message ?? '未知错误'}`);
    }
    return shader;
  };

  const vertexShader = compileShader(gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error('无法创建背景渲染程序');
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`背景渲染程序链接失败：${message ?? '未知错误'}`);
  }
  return {
    program,
    attributes: Object.fromEntries(
      attributeNames.map((name) => [name, gl.getAttribLocation(program, name)]),
    ),
    uniforms: Object.fromEntries(
      uniformNames.map((name) => [name, gl.getUniformLocation(program, name)]),
    ),
  };
}

export class FluidRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly pulseRef?: RefObject<PulseFrame>;
  private readonly gl: WebGLRenderingContext;
  private readonly meshProgram: ProgramInfo;
  private readonly materialProgram: ProgramInfo;
  private readonly blurProgram: ProgramInfo;
  private readonly quadBuffer: WebGLBuffer;
  private materialElapsed = 0;
  private artworkStates: ArtworkState[] = [];
  private hasArtwork = false;
  private target: RenderTarget | null = null;
  private blurTarget: RenderTarget | null = null;
  private animationFrame = 0;
  private lastFrame = 0;
  private lastRenderTime = 0;
  private artworkRequest = 0;
  private readonly audioResponse = new AudioResponse();
  private dark = false;
  private active = true;
  private bufferReleased = false;
  private visible = !document.hidden;
  private disposed = false;
  private resizeTimer: number | null = null;

  constructor(canvas: HTMLCanvasElement, pulseRef?: RefObject<PulseFrame>) {
    this.canvas = canvas;
    this.pulseRef = pulseRef;
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: true,
      depth: false,
    });
    if (!gl) throw new Error('当前环境不支持 WebGL 背景');
    this.gl = gl;
    this.meshProgram = compileProgram(
      gl,
      MESH_VERTEX_SHADER,
      MESH_FRAGMENT_SHADER,
      ['a_from', 'a_to', 'a_uv'],
      ['u_texture', 'u_warp', 'u_alpha'],
    );
    this.materialProgram = compileProgram(
      gl,
      QUAD_VERTEX_SHADER,
      MATERIAL_FRAGMENT_SHADER,
      ['a_position'],
      [
        'u_texture',
        'u_rotation01',
        'u_rotation2',
        'u_viewScale',
        'u_pulseScale',
        'u_exposure',
        'u_contrast',
        'u_saturation',
      ],
    );
    this.blurProgram = compileProgram(
      gl,
      QUAD_VERTEX_SHADER,
      BLUR_FRAGMENT_SHADER,
      ['a_position'],
      ['u_texture', 'u_direction', 'u_size'],
    );

    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(this.meshProgram.program);
    gl.uniform1i(this.meshProgram.uniforms.u_texture, 0);
    for (const program of [this.materialProgram, this.blurProgram]) {
      gl.useProgram(program.program);
      gl.uniform1i(program.uniforms.u_texture, 0);
    }

    const quadBuffer = gl.createBuffer();
    if (!quadBuffer) {
      gl.deleteProgram(this.meshProgram.program);
      gl.deleteProgram(this.materialProgram.program);
      gl.deleteProgram(this.blurProgram.program);
      throw new Error('无法创建网格背景缓冲区');
    }
    this.quadBuffer = quadBuffer;

    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );

    this.artworkStates.push(this.createArtworkState());
    this.resizeNow();
    this.requestFrame();
  }

  private createPinchBuffers(vertical: boolean): PinchBuffers {
    const gl = this.gl;
    const vertexBuffer = gl.createBuffer();
    const indexBuffer = gl.createBuffer();
    if (!vertexBuffer || !indexBuffer) {
      if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
      if (indexBuffer) gl.deleteBuffer(indexBuffer);
      throw new Error('无法创建网格背景缓冲区');
    }
    const geometry = createPinchGeometry(vertical);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, geometry.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
    return {
      vertexBuffer,
      indexBuffer,
      indexCount: geometry.indices.length,
    };
  }

  private deletePinchBuffers(pinch: PinchBuffers) {
    this.gl.deleteBuffer(pinch.vertexBuffer);
    this.gl.deleteBuffer(pinch.indexBuffer);
  }

  private configureArtworkTexture() {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private createArtworkState(artwork?: ImageBitmap): ArtworkState {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('无法创建背景封面纹理');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    if (artwork) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, artwork);
    } else {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([76, 82, 88, 255]),
      );
    }
    this.configureArtworkTexture();
    return {
      texture,
      alpha: 1,
      portraitPinch: this.createPinchBuffers(true),
      landscapePinch: this.createPinchBuffers(false),
    };
  }

  private deleteArtworkState(state: ArtworkState) {
    this.gl.deleteTexture(state.texture);
    this.deletePinchBuffers(state.portraitPinch);
    this.deletePinchBuffers(state.landscapePinch);
  }

  private createTarget(width: number, height: number): RenderTarget {
    const gl = this.gl;
    const texture = gl.createTexture();
    const framebuffer = gl.createFramebuffer();
    if (!texture || !framebuffer) {
      if (texture) gl.deleteTexture(texture);
      if (framebuffer) gl.deleteFramebuffer(framebuffer);
      throw new Error('无法创建网格背景离屏缓冲区');
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(framebuffer);
      throw new Error('网格背景离屏缓冲区不完整');
    }
    return { width, height, framebuffer, texture };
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
    const pixelScale = window.devicePixelRatio * RENDER_SCALE;
    const width = Math.max(2, Math.ceil(this.canvas.clientWidth * pixelScale));
    const height = Math.max(2, Math.ceil(this.canvas.clientHeight * pixelScale));
    if (this.canvas.width === width && this.canvas.height === height && this.target) return;
    const materialScale = MATERIAL_SIZE / Math.max(width, height);
    const materialWidth = Math.max(1, Math.round(width * materialScale));
    const materialHeight = Math.max(1, Math.round(height * materialScale));
    if (this.target?.width !== materialWidth || this.target.height !== materialHeight) {
      this.deleteTargets();
      this.target = this.createTarget(materialWidth, materialHeight);
      this.blurTarget = this.createTarget(materialWidth, materialHeight);
    }
    this.canvas.width = width;
    this.canvas.height = height;
    // 修改 canvas backing store 会立即清空默认 framebuffer。必须在同一任务中
    // 完成新尺寸的首帧呈现，避免全屏切换时把清空后的黑帧交给合成器。
    this.renderFrame();
    this.canvas.style.visibility = 'visible';
    this.requestFrame();
  }

  private bindTexture(texture: WebGLTexture) {
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
  }

  private renderMesh(state: ArtworkState) {
    if (!this.target) return;
    const gl = this.gl;
    const program = this.meshProgram;
    const { width, height } = this.canvas;
    const pinch = width > height ? state.landscapePinch : state.portraitPinch;
    gl.useProgram(program.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.uniform1f(
      program.uniforms.u_warp,
      0.5 + 0.5 * Math.sin(this.materialElapsed / WARP_PERIOD_MS),
    );
    gl.uniform1f(program.uniforms.u_alpha, artworkEasing(state.alpha));
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const stride = PINCH_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT;
    gl.bindBuffer(gl.ARRAY_BUFFER, pinch.vertexBuffer);
    const attributeNames = ['a_from', 'a_to', 'a_uv'] as const;
    for (let index = 0; index < attributeNames.length; index += 1) {
      const location = program.attributes[attributeNames[index]];
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(
        location,
        2,
        gl.FLOAT,
        false,
        stride,
        index * 2 * Float32Array.BYTES_PER_ELEMENT,
      );
    }

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, pinch.indexBuffer);
    this.bindTexture(this.target.texture);
    gl.drawElements(gl.TRIANGLES, pinch.indexCount, gl.UNSIGNED_SHORT, 0);
  }

  private renderMaterial(state: ArtworkState) {
    if (!this.target || !this.blurTarget) return;
    const gl = this.gl;
    const program = this.materialProgram;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
    const { width, height } = this.target;
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.disableVertexAttribArray(this.meshProgram.attributes.a_from);
    gl.disableVertexAttribArray(this.meshProgram.attributes.a_to);
    gl.disableVertexAttribArray(this.meshProgram.attributes.a_uv);
    gl.enableVertexAttribArray(program.attributes.a_position);
    gl.vertexAttribPointer(program.attributes.a_position, 2, gl.FLOAT, false, 0, 0);
    // 网格贴图时画面上下翻转，这里取负，屏幕上才是逆时针。
    const angle = (-this.materialElapsed / ROTATION_PERIOD_MS) * 2 * Math.PI;
    gl.uniform4f(
      program.uniforms.u_rotation01,
      Math.cos(angle),
      Math.sin(angle),
      Math.cos((angle * 120) / 70),
      Math.sin((angle * 120) / 70),
    );
    gl.uniform2f(
      program.uniforms.u_rotation2,
      Math.cos((angle * 120) / 90),
      Math.sin((angle * 120) / 90),
    );
    gl.uniform1f(program.uniforms.u_pulseScale, this.audioResponse.scale);
    gl.uniform1f(program.uniforms.u_exposure, this.dark ? DARK_EXPOSURE : LIGHT_EXPOSURE);
    gl.uniform1f(program.uniforms.u_contrast, this.audioResponse.contrast);
    const saturation = this.canvas.width > this.canvas.height ? 2.4 : 2;
    gl.uniform1f(program.uniforms.u_saturation, saturation + this.audioResponse.saturationBoost);
    // The cover fills the longer side; the shorter side shows its middle part.
    gl.uniform2f(
      program.uniforms.u_viewScale,
      Math.min(1, width / height),
      Math.min(1, height / width),
    );
    this.bindTexture(state.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.useProgram(this.blurProgram.program);
    gl.uniform2f(this.blurProgram.uniforms.u_size, width, height);
    gl.enableVertexAttribArray(this.blurProgram.attributes.a_position);
    gl.vertexAttribPointer(this.blurProgram.attributes.a_position, 2, gl.FLOAT, false, 0, 0);
    // Blur the changing layer boundaries, not the source artwork. All taps stay low-res.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurTarget.framebuffer);
    this.bindTexture(this.target.texture);
    gl.uniform2f(this.blurProgram.uniforms.u_direction, 1 / width, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
    this.bindTexture(this.blurTarget.texture);
    gl.uniform2f(this.blurProgram.uniforms.u_direction, 0, 1 / height);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private renderFrame() {
    for (const state of this.artworkStates) {
      this.renderMaterial(state);
      this.renderMesh(state);
    }
  }

  private advanceArtworkTransition(elapsed: number) {
    for (let index = 1; index < this.artworkStates.length; index += 1) {
      const state = this.artworkStates[index];
      state.alpha = Math.min(1, state.alpha + elapsed / TRANSITION_MS);
    }

    let latestOpaqueIndex = -1;
    for (let index = 1; index < this.artworkStates.length; index += 1) {
      if (this.artworkStates[index].alpha >= 1) latestOpaqueIndex = index;
    }
    if (latestOpaqueIndex <= 0) return;
    const obsoleteStates = this.artworkStates.splice(0, latestOpaqueIndex);
    for (const state of obsoleteStates) this.deleteArtworkState(state);
  }

  private draw = (time: number) => {
    this.animationFrame = 0;
    if (!this.active || !this.visible || this.disposed || !this.target) return;
    if (this.lastFrame === 0) {
      this.lastFrame = time;
      this.lastRenderTime = time;
    }
    const elapsed = time - this.lastFrame;
    const frameInterval = 1000 / 30;
    if (elapsed < frameInterval) {
      this.requestFrame();
      return;
    }
    // 限帧余量只用于安排下一帧，动画按两次实际绘制的时间差推进。
    const frameElapsed = Math.min(time - this.lastRenderTime, 250);
    this.lastFrame = time - (elapsed % frameInterval);
    this.lastRenderTime = time;
    this.audioResponse.update(this.pulseRef?.current ?? SILENT_PULSE_FRAME, frameElapsed, time);
    this.materialElapsed += frameElapsed;
    this.advanceArtworkTransition(frameElapsed);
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

  setDark(dark: boolean) {
    this.dark = dark;
  }

  setActive(active: boolean, releaseBuffer: boolean) {
    this.active = active;
    const wasBufferReleased = this.bufferReleased;
    this.bufferReleased = releaseBuffer;
    if (active) {
      this.lastFrame = 0;
      if (wasBufferReleased) this.resizeNow();
      this.requestFrame();
    } else {
      this.cancelFrame();
      if (releaseBuffer) {
        this.canvas.width = 1;
        this.canvas.height = 1;
      }
      this.audioResponse.reset();
      this.lastFrame = 0;
    }
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) {
      this.lastFrame = 0;
      this.requestFrame();
    } else {
      this.cancelFrame();
      this.audioResponse.reset();
      this.lastFrame = 0;
    }
  }

  private addArtworkState(artwork: ImageBitmap) {
    const nextState = this.createArtworkState(artwork);
    if (!this.hasArtwork || !this.active || !this.visible) {
      for (const state of this.artworkStates) this.deleteArtworkState(state);
      this.artworkStates = [nextState];
    } else {
      nextState.alpha = 0;
      this.artworkStates.push(nextState);
    }
    this.hasArtwork = true;
    this.requestFrame();
  }

  async setArtwork(src: string) {
    const request = ++this.artworkRequest;
    const decode = (source: ImageBitmapSource) =>
      createImageBitmap(source, {
        resizeWidth: ARTWORK_TEXTURE_SIZE,
        resizeHeight: ARTWORK_TEXTURE_SIZE,
        resizeQuality: 'high',
      });
    let artwork: ImageBitmap;
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`封面读取失败：${response.status}`);
      artwork = await decode(await response.blob());
    } catch (error) {
      try {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.src = src;
        await image.decode();
        artwork = await decode(image);
      } catch (fallbackError) {
        if (request !== this.artworkRequest) return;
        console.error('网格背景封面加载失败', error, fallbackError);
        return;
      }
    }
    if (!this.disposed && request === this.artworkRequest) this.addArtworkState(artwork);
    artwork.close();
  }

  dispose() {
    this.disposed = true;
    this.artworkRequest += 1;
    this.cancelFrame();
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.deleteTargets();
    for (const state of this.artworkStates) this.deleteArtworkState(state);
    this.artworkStates = [];
    this.gl.deleteBuffer(this.quadBuffer);
    this.gl.deleteProgram(this.meshProgram.program);
    this.gl.deleteProgram(this.materialProgram.program);
    this.gl.deleteProgram(this.blurProgram.program);
  }
}
