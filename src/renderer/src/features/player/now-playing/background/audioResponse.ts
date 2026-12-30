/** 低、中、高三个频段在整体声音里的占比，乘以响度，取值 0 到 1。 */
export type PulseReport = readonly [low: number, mid: number, high: number];

export interface PulseFrame {
  readonly generation: number;
  /** 按时间从旧到新排列，尚未填满的历史按静音处理。 */
  readonly recent: readonly PulseReport[];
  readonly receivedAt: number;
}

const SAMPLE_WEIGHTS = [0.1, 0.2, 0.3, 0.4] as const;
export const RECENT_REPORT_COUNT = SAMPLE_WEIGHTS.length;

export const SILENT_PULSE_FRAME: PulseFrame = { generation: 0, recent: [], receivedAt: 0 };

const MISSING_REPORT_MS = 250;
const REFERENCE_FRAME_MS = 1000 / 30;
const DECAY = [0.98, 0.99, 0.999] as const;
const SCALE_AMOUNT = 0.33;
const MID_SCALE_SHARE = 0.1;
const CONTRAST_AMOUNT = 0.076;
const SATURATION_AMOUNT = 0.166;

/** 压低弱信号、收住强信号，两端变化平缓。 */
const smootherStep = (value: number) => value ** 3 * (value * (value * 6 - 15) + 10);

export class AudioResponse {
  private readonly peaks = [0, 0, 0];
  private readonly levels = [0, 0, 0];

  update(frame: PulseFrame, elapsedMilliseconds: number, now: number) {
    // 暂停、切歌时没有新强度，已有的起伏照常回落，画面不会跳变。
    const reports = now - frame.receivedAt <= MISSING_REPORT_MS ? frame.recent : [];
    const offset = RECENT_REPORT_COUNT - reports.length;
    const frames = elapsedMilliseconds / REFERENCE_FRAME_MS;
    const follow = 1 - 0.5 ** frames;
    for (let band = 0; band < this.levels.length; band += 1) {
      const input = reports.reduce(
        (sum, report, index) => sum + report[band] * SAMPLE_WEIGHTS[offset + index],
        0,
      );
      const released = this.peaks[band] * DECAY[band] ** frames;
      this.peaks[band] = Math.max(input, released);
      this.levels[band] += (this.peaks[band] - this.levels[band]) * follow;
    }
  }

  /** 图层放大倍数，主要由低频带动。 */
  get scale() {
    const low = smootherStep(this.levels[0]);
    const mid = smootherStep(this.levels[1]);
    return 1 + SCALE_AMOUNT * (low + (mid - low) * MID_SCALE_SHARE) ** 2;
  }

  get contrast() {
    return 1 + CONTRAST_AMOUNT * smootherStep(this.levels[0]);
  }

  get saturationBoost() {
    return SATURATION_AMOUNT * smootherStep(this.levels[2]);
  }

  reset() {
    this.peaks.fill(0);
    this.levels.fill(0);
  }
}
