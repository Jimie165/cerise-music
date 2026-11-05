// 律动平滑与缩放映射移植自 Lyricify Backgrounds 的 AppleMusicSpectrumAnalysis.GetImageScales
// (https://github.com/WXRIW/Lyricify-Backgrounds)，原作遵循 Apache License 2.0。
// 修改：逐帧常数按 60fps 基准换算为与帧间隔无关的形式。

export const RECENT_REPORT_COUNT = 4;

export interface PulseFrame {
  readonly generation: number;
  /** 最近几次律动强度，按时间从旧到新，长度为 RECENT_REPORT_COUNT。 */
  readonly recent: readonly number[];
  readonly receivedAt?: number;
}

export const SILENT_PULSE_FRAME: PulseFrame = {
  generation: 0,
  recent: new Array<number>(RECENT_REPORT_COUNT).fill(0),
};

const SAMPLE_RAMP = [0.1, 0.2, 0.3, 0.4] as const;
// 两条通道使用不同的目标衰减，主通道回落更快。
const TARGET_DECAY = [0.98, 0.99] as const;
const POWER_FOLLOW = 0.5;
const PULSE_POWER_MIX = 0.1;
const PULSE_INTENSITY = 0.33;
const MISSING_REPORT_MS = 250;
const REFERENCE_FRAME_MS = 1000 / 60;

const smoothPower = (value: number) => {
  const x = Math.min(1, Math.max(0, value));
  return x * x * x * (x * (x * 6 - 15) + 10);
};

export class AudioResponse {
  private generation = 0;
  private readonly target = [0, 0];
  private readonly power = [0, 0];

  update(frame: PulseFrame, elapsedMilliseconds: number, now = performance.now()) {
    if (frame.generation !== this.generation) {
      this.reset();
      this.generation = frame.generation;
    }
    const current =
      frame.generation !== 0 &&
      frame.receivedAt !== undefined &&
      now - frame.receivedAt <= MISSING_REPORT_MS;
    let weighted = 0;
    if (current) {
      for (let index = 0; index < RECENT_REPORT_COUNT; index += 1) {
        weighted += frame.recent[index] * SAMPLE_RAMP[index];
      }
    }
    const frames = Math.max(0, elapsedMilliseconds) / REFERENCE_FRAME_MS;
    const follow = 1 - (1 - POWER_FOLLOW) ** frames;
    for (let lane = 0; lane < 2; lane += 1) {
      this.target[lane] = Math.max(weighted, this.target[lane] * TARGET_DECAY[lane] ** frames);
      this.power[lane] += (this.target[lane] - this.power[lane]) * follow;
      if (this.power[lane] < 0.0001 && this.target[lane] < 0.0001) {
        this.power[lane] = this.target[lane] = 0;
      }
    }
  }

  get scale() {
    const first = smoothPower(this.power[0]);
    const power = first + (smoothPower(this.power[1]) - first) * PULSE_POWER_MIX;
    return 1 + PULSE_INTENSITY * power * power;
  }

  reset() {
    this.generation = 0;
    this.target.fill(0);
    this.power.fill(0);
  }
}
