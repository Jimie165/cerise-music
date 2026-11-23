import type { AutoMixMode } from '@shared/automix.js';
import type { MixAnalyzer } from '@main/automix/analyzer.js';
import { planMix, planSpatialMix } from '@main/automix/planner.js';
import type { TrackAnalysis } from '@main/automix/planner.js';

export interface MixSource {
  identity: string;
  duration: number;
  file(signal: AbortSignal): Promise<string>;
}
type Invoke = (
  method: 'audio.snapshot' | 'audio.setMixPlan',
  args?: Record<string, unknown>,
) => Promise<unknown>;

/**
 * Owns one queue pair. Analysis lives as long as the pair; seeks only re-plan against it.
 * Late replies can never install a plan into a newer session/token.
 */
export class MixCoordinator {
  private enabled = false;
  private mode: AutoMixMode = 'standard';
  setMode(mode: AutoMixMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.schedule();
  }
  private current: { session: number; source: MixSource } | null = null;
  private next: { token: string; source: MixSource } | null = null;
  private analysis: {
    key: string;
    controller: AbortController;
    result: Promise<[TrackAnalysis, TrackAnalysis]>;
  } | null = null;
  private task = new AbortController();
  private pending: Promise<void> = Promise.resolve();
  private readonly analyzer: Pick<MixAnalyzer, 'analyze'>;
  private readonly invoke: Invoke;
  constructor(analyzer: Pick<MixAnalyzer, 'analyze'>, invoke: Invoke) {
    this.analyzer = analyzer;
    this.invoke = invoke;
  }
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.schedule();
  }
  setCurrent(session: number, source: MixSource): void {
    this.current = { session, source };
    this.next = null;
    this.schedule();
  }
  setNext(token: string, source: MixSource | null): void {
    if (source && this.next?.token === token && this.next.source.identity === source.identity)
      return;
    this.next = source ? { token, source } : null;
    this.schedule();
  }
  advance(session: number, token: string): void {
    this.current = this.next?.token === token ? { session, source: this.next.source } : null;
    this.next = null;
    this.schedule();
  }
  invalidate(): void {
    this.task.abort();
    this.analysis?.controller.abort();
    this.analysis = null;
  }
  /** Re-plans after a seek; the pair's analysis keeps running. */
  refresh(): void {
    this.schedule();
  }
  async close(): Promise<void> {
    this.invalidate();
    await this.pending;
  }
  private analyze(
    current: { source: MixSource },
    next: { token: string; source: MixSource },
  ): Promise<[TrackAnalysis, TrackAnalysis]> {
    const key = JSON.stringify([current.source.identity, next.token, next.source.identity]);
    if (this.analysis?.key === key) return this.analysis.result;
    this.analysis?.controller.abort();
    const controller = new AbortController(),
      { signal } = controller;
    const result = (async (): Promise<[TrackAnalysis, TrackAnalysis]> => {
      const aFile = await current.source.file(signal);
      signal.throwIfAborted();
      // Prepare the next source while the current tail runs. Inference stays serial.
      const preparation = new AbortController();
      const preparing = AbortSignal.any([signal, preparation.signal]);
      const [a, bFile] = await Promise.all([
        this.analyzer.analyze(aFile, current.source.duration, 'tail', preparing),
        next.source.file(preparing),
      ]).catch((error: unknown) => {
        preparation.abort();
        throw error;
      });
      signal.throwIfAborted();
      return [a, await this.analyzer.analyze(bFile, next.source.duration, 'head', signal)];
    })();
    // Each planning pass reports the failure; a later pass retries (e.g. a dropped download).
    result.catch(() => {
      if (this.analysis?.result === result) this.analysis = null;
    });
    this.analysis = { key, controller, result };
    return result;
  }
  private schedule(): void {
    this.task.abort();
    this.task = new AbortController();
    const { signal } = this.task,
      current = this.current,
      next = this.next,
      mode = this.mode;
    if (!this.enabled || !current || !next) {
      this.analysis?.controller.abort();
      this.analysis = null;
      return;
    }
    const analysis = this.analyze(current, next);
    const analysisSignal = this.analysis!.controller.signal;
    this.pending = (async () => {
      const [a, b] = await analysis;
      signal.throwIfAborted();
      const snapshot = (await this.invoke('audio.snapshot')) as {
        session_id: number;
        path: string;
        position: number;
        spatial_playback: boolean;
        spatial_next: boolean;
      };
      signal.throwIfAborted();
      if (snapshot.session_id !== current.session || snapshot.path !== current.source.identity)
        return;
      const spatial = snapshot.spatial_playback || snapshot.spatial_next;
      const plan = spatial
        ? planSpatialMix(a, b, snapshot.position, mode)
        : planMix(a, b, snapshot.position, mode);
      const pair = { session: current.session, token: next.token };
      if (!plan) {
        if (spatial) await this.invoke('audio.setMixPlan', { ...pair, spatial: null });
        console.info('[automix] No covered, confident transition; playing in sequence');
        return;
      }
      signal.throwIfAborted();
      const accepted = await this.invoke(
        'audio.setMixPlan',
        spatial ? { ...pair, spatial: plan } : { ...pair, ...plan },
      );
      if (!accepted)
        console.info('[automix] Plan arrived after its preparation deadline; playing in sequence');
      else
        console.info(
          '[automix-plan]',
          JSON.stringify({
            session: current.session,
            token: next.token,
            sources: [current.source.identity, next.source.identity],
            plan: { ...plan, clock_a: undefined, clock_b: undefined },
          }),
        );
    })().catch((error: unknown) => {
      if (!signal.aborted && !analysisSignal.aborted)
        console.warn('[automix] Analysis unavailable; playing in sequence', error);
    });
  }
}
