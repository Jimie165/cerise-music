import type { RefObject } from 'react';

import {
  AudioResponse,
  SILENT_PULSE_FRAME,
  type PulseFrame,
} from '@/features/player/now-playing/background/audioResponse';
import {
  ARTWORK_TEXTURE_SIZE,
  preprocessArtwork,
} from '@/features/player/now-playing/background/artworkPreprocess';
import {
  createPinchGeometry,
  PINCH_VERTEX_FLOATS,
  PinchWeightField,
  selectPresetSlot,
} from '@/features/player/now-playing/background/pinchMesh';

const RENDER_SCALE = 0.75;
const FLOW_SPEED = 0.2;
const ARTWORK_TRANSITION_MS = 1600;
const MATERIAL_SIZE = 128;

const MESH_VERTEX_SHADER = `
precision highp float;
attribute vec2 a_from;
attribute vec2 a_to;
attribute vec2 a_uv;
varying vec2 v_uv;
uniform float u_aspect;
uniform float u_textureScale;
// Column k holds weight-node row k; nodes sit at grid coordinates 0, 1, 2.
uniform mat3 u_weights;
float field(vec3 nodes, float x) {
    // Piecewise smoothstep interpolation: C1 at the nodes, no branching.
    return mix(nodes.x, nodes.y, smoothstep(0.0, 1.0, x))
        + mix(nodes.y, nodes.z, smoothstep(1.0, 2.0, x)) - nodes.y;
}
void main() {
    v_uv = a_uv * u_textureScale + (1.0 - u_textureScale) * 0.5;
    vec2 grid = a_uv * 2.0;
    float weight = field(vec3(
        field(u_weights[0], grid.x),
        field(u_weights[1], grid.x),
        field(u_weights[2], grid.x)), grid.y);
    vec2 position = mix(a_from, a_to, weight);
    if (u_aspect > 1.0) {
        position.y *= u_aspect;
    } else {
        position.x /= u_aspect;
    }
    gl_Position = vec4(position, 0.0, 1.0);
}
`;

const MESH_FRAGMENT_SHADER = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_texture;
uniform float u_colorScale;
uniform float u_alpha;

const float INV_255 = 1.0 / 255.0;
const float HALF_INV_255 = 0.5 / 255.0;

float gradientNoise(vec2 coordinate) {
    return fract(52.9829189 * fract(dot(coordinate, vec2(0.06711056, 0.00583715))));
}

void main() {
    vec3 color = texture2D(u_texture, v_uv).rgb;

    color *= u_colorScale;

    // 使用显示空间亮度平滑保护暗部，避免暗角把深色边缘继续压黑。
    float brightness = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float highlightWeight = smoothstep(0.18, 0.65, brightness);
    float edgeWeight = smoothstep(0.3, 0.8, distance(v_uv, vec2(0.5)));
    color *= 1.0 - 0.4 * edgeWeight * highlightWeight;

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
uniform float u_pulseScale;
vec2 inverseRotate(vec2 p, vec2 rotation) {
    return vec2(rotation.x * p.x + rotation.y * p.y,
        -rotation.y * p.x + rotation.x * p.y);
}
vec3 layer(vec3 under, vec2 p, vec2 offset, float size, vec2 rotation) {
    vec2 uv = inverseRotate((p - offset) / size, rotation) * 0.5 + 0.5;
    float coverage = step(0.0, uv.x) * step(uv.x, 1.0)
        * step(0.0, uv.y) * step(uv.y, 1.0);
    return mix(under, texture2D(u_texture, clamp(uv, 0.0, 1.0)).rgb, coverage);
}
void main() {
    // The fill underneath stays fixed; the rotating layers expand together from the center.
    vec3 color = texture2D(u_texture, v_uv).rgb;
    vec2 p = (v_uv * 2.0 - 1.0) / u_pulseScale;
    color = layer(color, p, vec2(0.0), 1.4, u_rotation01.xy);
    color = layer(color, p, vec2(-0.25, 0.15), 0.7, u_rotation01.zw);
    color = layer(color, inverseRotate(p, u_rotation01.xy), vec2(0.7), 0.7, u_rotation2);
    gl_FragColor = vec4(color, 1.0);
}
`;

const BLUR_FRAGMENT_SHADER = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_direction;
uniform bool u_protectColor;
void main() {
    // Normalized Gaussian (sigma 10, radius 24), pairing adjacent texels with linear filtering.
    vec3 color = texture2D(u_texture, v_uv).rgb * 0.04047074;
    color += (texture2D(u_texture, v_uv + u_direction * 1.496250).rgb
        + texture2D(u_texture, v_uv - u_direction * 1.496250).rgb) * 0.07993826;
    color += (texture2D(u_texture, v_uv + u_direction * 3.491251).rgb
        + texture2D(u_texture, v_uv - u_direction * 3.491251).rgb) * 0.07604913;
    color += (texture2D(u_texture, v_uv + u_direction * 5.486253).rgb
        + texture2D(u_texture, v_uv - u_direction * 5.486253).rgb) * 0.06951931;
    color += (texture2D(u_texture, v_uv + u_direction * 7.481259).rgb
        + texture2D(u_texture, v_uv - u_direction * 7.481259).rgb) * 0.06106442;
    color += (texture2D(u_texture, v_uv + u_direction * 9.476268).rgb
        + texture2D(u_texture, v_uv - u_direction * 9.476268).rgb) * 0.05153979;
    color += (texture2D(u_texture, v_uv + u_direction * 11.471282).rgb
        + texture2D(u_texture, v_uv - u_direction * 11.471282).rgb) * 0.04179926;
    color += (texture2D(u_texture, v_uv + u_direction * 13.466301).rgb
        + texture2D(u_texture, v_uv - u_direction * 13.466301).rgb) * 0.03257362;
    color += (texture2D(u_texture, v_uv + u_direction * 15.461327).rgb
        + texture2D(u_texture, v_uv - u_direction * 15.461327).rgb) * 0.02439130;
    color += (texture2D(u_texture, v_uv + u_direction * 17.456361).rgb
        + texture2D(u_texture, v_uv - u_direction * 17.456361).rgb) * 0.01754992;
    color += (texture2D(u_texture, v_uv + u_direction * 19.451404).rgb
        + texture2D(u_texture, v_uv - u_direction * 19.451404).rgb) * 0.01213352;
    color += (texture2D(u_texture, v_uv + u_direction * 21.446456).rgb
        + texture2D(u_texture, v_uv - u_direction * 21.446456).rgb) * 0.00806064;
    color += (texture2D(u_texture, v_uv + u_direction * 23.441519).rgb
        + texture2D(u_texture, v_uv - u_direction * 23.441519).rgb) * 0.00514545;
    // Apply once, after both blur axes: only vivid, high-peak regions need protection.
    if (u_protectColor) {
        float peak = max(color.r, max(color.g, color.b));
        float trough = min(color.r, min(color.g, color.b));
        float protection = smoothstep(0.65, 0.86, peak)
            * smoothstep(0.45, 0.78, peak - trough);
        float gray = dot(color, vec3(0.2126, 0.7152, 0.0722));
        // Reduce chroma and exposure together, rather than washing vivid colors to pale gray.
        color = mix(color, vec3(gray), 0.16 * protection) * (1.0 - 0.12 * protection);
    }
    gl_FragColor = vec4(color, 1.0);
}
`;

interface ProgramInfo {
  program: WebGLProgram;
  attributes: Record<string, number>;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface RenderTarget {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
}

interface PinchBuffers {
  vertexBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  indexCount: number;
  textureScale: number;
}

interface MeshState {
  texture: WebGLTexture;
  alpha: number;
  presetSlot: number;
  pinch: PinchBuffers;
}

// 换封面时新背景先快速盖上大半（约 0.7s 达 85%），再用较长的尾段收稳，曲线取自 Apple Music 智能混音的背景切换。
const easeOutCubic = (value: number) => 1 - (1 - value) ** 3;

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
  private readonly weightField = new PinchWeightField();
  private vertical: boolean;
  private materialElapsed = 0;
  private meshStates: MeshState[] = [];
  private target: RenderTarget | null = null;
  private blurTarget: RenderTarget | null = null;
  private animationFrame = 0;
  private lastFrame = 0;
  private lastAudioFrame = 0;
  private artworkRequest = 0;
  private currentArtwork: ImageData | null = null;
  private readonly audioResponse = new AudioResponse();
  private active = true;
  private bufferReleased = false;
  private visible = !document.hidden;
  private disposed = false;
  private resizeTimer: number | null = null;

  constructor(canvas: HTMLCanvasElement, pulseRef?: RefObject<PulseFrame>) {
    this.canvas = canvas;
    this.pulseRef = pulseRef;
    this.vertical = canvas.clientHeight > canvas.clientWidth;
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
      ['u_texture', 'u_colorScale', 'u_aspect', 'u_textureScale', 'u_weights', 'u_alpha'],
    );
    this.materialProgram = compileProgram(
      gl,
      QUAD_VERTEX_SHADER,
      MATERIAL_FRAGMENT_SHADER,
      ['a_position'],
      ['u_texture', 'u_rotation01', 'u_rotation2', 'u_pulseScale'],
    );
    this.blurProgram = compileProgram(
      gl,
      QUAD_VERTEX_SHADER,
      BLUR_FRAGMENT_SHADER,
      ['a_position'],
      ['u_texture', 'u_direction', 'u_protectColor'],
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

    this.meshStates.push(this.createMeshState());
    this.resizeNow();
    this.requestFrame();
  }

  private createPinchBuffers(presetSlot: number): PinchBuffers {
    const gl = this.gl;
    const vertexBuffer = gl.createBuffer();
    const indexBuffer = gl.createBuffer();
    if (!vertexBuffer || !indexBuffer) {
      if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
      if (indexBuffer) gl.deleteBuffer(indexBuffer);
      throw new Error('无法创建网格背景缓冲区');
    }
    const geometry = createPinchGeometry(presetSlot, this.vertical);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, geometry.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
    return {
      vertexBuffer,
      indexBuffer,
      indexCount: geometry.indices.length,
      textureScale: geometry.textureScale,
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

  private createMeshState(imageData?: ImageData, presetSlot = selectPresetSlot()): MeshState {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) {
      throw new Error('无法创建网格背景状态');
    }
    let pinch: PinchBuffers | null = null;
    try {
      pinch = this.createPinchBuffers(presetSlot);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      if (imageData) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imageData);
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
        presetSlot,
        pinch,
      };
    } catch (error) {
      gl.deleteTexture(texture);
      if (pinch) this.deletePinchBuffers(pinch);
      throw error;
    }
  }

  private deleteMeshState(state: MeshState) {
    this.gl.deleteTexture(state.texture);
    this.deletePinchBuffers(state.pinch);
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
    return { framebuffer, texture };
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
    const vertical = height > width;
    if (vertical !== this.vertical) {
      // Orientation picks between the portrait and landscape preset families for the same slot.
      this.vertical = vertical;
      if (this.currentArtwork)
        this.addArtworkState(this.currentArtwork, this.meshStates.at(-1)!.presetSlot);
    }
    if (!this.target) {
      const target = this.createTarget(MATERIAL_SIZE, MATERIAL_SIZE);
      try {
        this.blurTarget = this.createTarget(MATERIAL_SIZE, MATERIAL_SIZE);
        this.target = target;
      } catch (error) {
        this.gl.deleteFramebuffer(target.framebuffer);
        this.gl.deleteTexture(target.texture);
        throw error;
      }
    }
    this.canvas.width = width;
    this.canvas.height = height;
    this.gl.useProgram(this.meshProgram.program);
    this.gl.uniform1f(this.meshProgram.uniforms.u_aspect, width / height);
    // 修改 canvas backing store 会立即清空默认 framebuffer。必须在同一任务中
    // 完成新尺寸的首帧呈现，避免全屏切换时把清空后的黑帧交给合成器。
    this.renderFrame();
    this.canvas.style.visibility = 'visible';
    this.requestFrame();
  }

  private bindTexture(texture: WebGLTexture) {
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
  }

  private prepareMeshFrame() {
    const gl = this.gl;
    const program = this.meshProgram;
    gl.useProgram(program.program);
    gl.uniformMatrix3fv(program.uniforms.u_weights, false, this.weightField.values);
    gl.uniform1f(program.uniforms.u_colorScale, 1);
  }

  private renderMesh(state: MeshState) {
    if (!this.target) return;
    const gl = this.gl;
    const program = this.meshProgram;
    gl.useProgram(program.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(program.uniforms.u_alpha, easeOutCubic(state.alpha));
    gl.uniform1f(program.uniforms.u_textureScale, state.pinch.textureScale);

    const stride = PINCH_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT;
    gl.bindBuffer(gl.ARRAY_BUFFER, state.pinch.vertexBuffer);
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

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, state.pinch.indexBuffer);
    this.bindTexture(this.target.texture);
    gl.drawElements(gl.TRIANGLES, state.pinch.indexCount, gl.UNSIGNED_SHORT, 0);
  }

  private renderMaterial(state: MeshState) {
    if (!this.target || !this.blurTarget) return;
    const gl = this.gl;
    const program = this.materialProgram;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
    gl.viewport(0, 0, MATERIAL_SIZE, MATERIAL_SIZE);
    gl.disable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.disableVertexAttribArray(this.meshProgram.attributes.a_from);
    gl.disableVertexAttribArray(this.meshProgram.attributes.a_to);
    gl.disableVertexAttribArray(this.meshProgram.attributes.a_uv);
    gl.enableVertexAttribArray(program.attributes.a_position);
    gl.vertexAttribPointer(program.attributes.a_position, 2, gl.FLOAT, false, 0, 0);
    this.bindTexture(state.texture);
    const angle = (this.materialElapsed / 10000) * FLOW_SPEED * 2;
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
    // Material and mesh share a square domain; apply viewport aspect only in the mesh.
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.useProgram(this.blurProgram.program);
    gl.enableVertexAttribArray(this.blurProgram.attributes.a_position);
    gl.vertexAttribPointer(this.blurProgram.attributes.a_position, 2, gl.FLOAT, false, 0, 0);
    // Blur the changing layer boundaries, not the source artwork. All taps stay low-res.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurTarget.framebuffer);
    this.bindTexture(this.target.texture);
    gl.uniform2f(this.blurProgram.uniforms.u_direction, 1 / MATERIAL_SIZE, 0);
    gl.uniform1i(this.blurProgram.uniforms.u_protectColor, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.framebuffer);
    this.bindTexture(this.blurTarget.texture);
    gl.uniform2f(this.blurProgram.uniforms.u_direction, 0, 1 / MATERIAL_SIZE);
    gl.uniform1i(this.blurProgram.uniforms.u_protectColor, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private renderFrame() {
    if (!this.target) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.prepareMeshFrame();
    for (let index = 0; index < this.meshStates.length; index += 1) {
      const state = this.meshStates[index];
      this.renderMaterial(state);
      this.renderMesh(state);
    }
  }

  private advanceArtworkTransition(elapsed: number) {
    for (let index = 1; index < this.meshStates.length; index += 1) {
      const state = this.meshStates[index];
      state.alpha = Math.min(1, state.alpha + elapsed / ARTWORK_TRANSITION_MS);
    }

    let latestOpaqueIndex = -1;
    for (let index = 1; index < this.meshStates.length; index += 1) {
      if (this.meshStates[index].alpha >= 1) latestOpaqueIndex = index;
    }
    if (latestOpaqueIndex <= 0) return;
    const obsoleteStates = this.meshStates.splice(0, latestOpaqueIndex);
    for (const state of obsoleteStates) this.deleteMeshState(state);
  }

  private draw = (time: number) => {
    this.animationFrame = 0;
    if (!this.active || !this.visible || this.disposed || !this.target) return;
    if (this.lastFrame === 0) {
      this.lastFrame = time;
    }
    const elapsed = time - this.lastFrame;
    const frameInterval = 1000 / 30;
    if (elapsed < frameInterval) {
      this.requestFrame();
      return;
    }
    const frameElapsed = Math.min(elapsed, 250);
    this.lastFrame = time - (elapsed % frameInterval);
    const audioElapsed = this.lastAudioFrame === 0 ? frameInterval : time - this.lastAudioFrame;
    this.lastAudioFrame = time;
    this.audioResponse.update(this.pulseRef?.current ?? SILENT_PULSE_FRAME, audioElapsed, time);
    this.materialElapsed += frameElapsed;
    this.weightField.update(frameElapsed);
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
      this.lastAudioFrame = 0;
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
      this.lastAudioFrame = 0;
    }
  }

  private addArtworkState(imageData: ImageData, presetSlot?: number) {
    const nextState = this.createMeshState(imageData, presetSlot);
    if (!this.currentArtwork || !this.active || !this.visible) {
      for (const state of this.meshStates) this.deleteMeshState(state);
      nextState.alpha = 1;
      this.meshStates = [nextState];
    } else {
      nextState.alpha = 0;
      this.meshStates.push(nextState);
    }
    this.currentArtwork = imageData;
    this.requestFrame();
  }

  async setArtwork(src: string) {
    const request = ++this.artworkRequest;
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`封面读取失败：${response.status}`);
      const bitmap = await createImageBitmap(await response.blob(), {
        resizeWidth: ARTWORK_TEXTURE_SIZE,
        resizeHeight: ARTWORK_TEXTURE_SIZE,
        resizeQuality: 'high',
      });
      if (this.disposed || request !== this.artworkRequest) {
        bitmap.close();
        return;
      }
      let imageData: ImageData;
      try {
        imageData = preprocessArtwork(bitmap);
      } finally {
        bitmap.close();
      }
      if (this.disposed || request !== this.artworkRequest) return;
      this.addArtworkState(imageData);
    } catch (error) {
      try {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
          const element = new Image();
          element.crossOrigin = 'anonymous';
          element.onload = () => resolve(element);
          element.onerror = () => reject(new Error('封面图片解码失败'));
          element.src = src;
        });
        if (this.disposed || request !== this.artworkRequest) return;
        this.addArtworkState(preprocessArtwork(image));
      } catch (fallbackError) {
        if (request !== this.artworkRequest) return;
        console.error('网格背景封面加载失败', error, fallbackError);
      }
    }
  }

  dispose() {
    this.disposed = true;
    this.artworkRequest += 1;
    this.cancelFrame();
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    if (this.target) {
      this.gl.deleteFramebuffer(this.target.framebuffer);
      this.gl.deleteTexture(this.target.texture);
    }
    if (this.blurTarget) {
      this.gl.deleteFramebuffer(this.blurTarget.framebuffer);
      this.gl.deleteTexture(this.blurTarget.texture);
    }
    for (const state of this.meshStates) this.deleteMeshState(state);
    this.meshStates = [];
    this.currentArtwork = null;
    this.gl.deleteBuffer(this.quadBuffer);
    this.gl.deleteProgram(this.meshProgram.program);
    this.gl.deleteProgram(this.materialProgram.program);
    this.gl.deleteProgram(this.blurProgram.program);
  }
}
