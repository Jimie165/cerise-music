import { setTimeout as sleep } from 'node:timers/promises';
import type { AutoMixMode } from '@shared/automix.js';
import { analysisLeadSeconds, type MixAnalyzer } from '@main/automix/analyzer.js';
import { needsFullVocals, planMix, planSpatialMix } from '@main/automix/planner.js';
import type { TrackAnalysis } from '@main/automix/planner.js';

export interface MixSource {
  identity: string;
  duration: number;
  /** The complete audio; a download not yet on disk waits for `ready`, when inference is due. */
  file(signal: AbortSignal, ready: Promise<void>): Promise<string>;
}
/** Inference starts this far into a track, so tracks skipped early cost none. */
const SETTLE_MS = 10_000;
type Analyzer = Pick<MixAnalyzer, 'analyze' | 'timing'>;
interface PairAnalysis {
  a: TrackAnalysis;
  b: TrackAnalysis;
  complete(): Promise<[TrackAnalysis, TrackAnalysis]>;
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
  /** `since` is when position 0 played, on the performance clock. */
  private current: { session: number; source: MixSource; since: number } | null = null;
  private next: { token: string; source: MixSource } | null = null;
  private analysis: {
    key: string;
    controller: AbortController;
    result: Promise<PairAnalysis>;
    /** Ends the settle wait early. */
    wake: () => void;
  } | null = null;
  private task = new AbortController();
  private pending: Promise<void> = Promise.resolve();
  private readonly analyzer: Analyzer;
  private readonly invoke: Invoke;
  constructor(analyzer: Analyzer, invoke: Invoke) {
    this.analyzer = analyzer;
    this.invoke = invoke;
  }
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.schedule();
  }
  setCurrent(session: number, source: MixSource, position = 0): void {
    this.current = { session, source, since: performance.now() - position * 1000 };
    this.next = null;
    this.schedule();
  }
  setNext(token: string, source: MixSource | null): void {
    if (source && this.next?.token === token && this.next.source.identity === source.identity)
      return;
    this.next = source ? { token, source } : null;
    this.schedule();
  }
  advance(session: number, token: string, position: number): void {
    this.current =
      this.next?.token === token
        ? { session, source: this.next.source, since: performance.now() - position * 1000 }
        : null;
    this.next = null;
    this.schedule();
  }
  invalidate(): void {
    this.task.abort();
    this.analysis?.controller.abort();
    this.analysis = null;
  }
  /** Re-plans after a seek; the pair's analysis keeps running, or starts now. */
  refresh(): void {
    this.analysis?.wake();
    this.schedule();
  }
  async close(): Promise<void> {
    this.invalidate();
    await this.pending;
  }
  private analyze(
    current: { source: MixSource; since: number },
    next: { token: string; source: MixSource },
  ): Promise<PairAnalysis> {
    const key = JSON.stringify([current.source.identity, next.token, next.source.identity]);
    if (this.analysis?.key === key) return this.analysis.result;
    this.analysis?.controller.abort();
    const controller = new AbortController(),
      { signal } = controller;
    const settle = new AbortController();
    const elapsed = performance.now() - current.since;
    const lead = analysisLeadSeconds(current.source.duration, this.analyzer.timing);
    const wait = Math.min(SETTLE_MS, (current.source.duration - lead) * 1000) - elapsed;
    // Cached analyses skip it; an abort ends it too, and the analyzer then sees the signal.
    const ready =
      wait > 0
        ? sleep(wait, undefined, { signal: AbortSignal.any([signal, settle.signal]) }).catch(
            () => {},
          )
        : Promise.resolve();
    const result = (async (): Promise<PairAnalysis> => {
      const aFile = await current.source.file(signal, ready);
      signal.throwIfAborted();
      // Prepare the next source while the current tail runs. Inference stays serial.
      const preparation = new AbortController();
      const preparing = AbortSignal.any([signal, preparation.signal]);
      const [a, bFile] = await Promise.all([
        this.analyzer.analyze(aFile, current.source.duration, 'tail', preparing, ready),
        next.source.file(preparing, ready),
      ]).catch((error: unknown) => {
        preparation.abort();
        throw error;
      });
      signal.throwIfAborted();
      const b = await this.analyzer.analyze(bFile, next.source.duration, 'head', signal, ready);
      let full: Promise<[TrackAnalysis, TrackAnalysis]> | undefined;
      const complete = async (): Promise<[TrackAnalysis, TrackAnalysis]> => {
        const tail = a.partial_voice
          ? await this.analyzer.analyze(
              aFile,
              current.source.duration,
              'tail',
              signal,
              ready,
              'full',
            )
          : a;
        signal.throwIfAborted();
        const head = b.partial_voice
          ? await this.analyzer.analyze(bFile, next.source.duration, 'head', signal, ready, 'full')
          : b;
        return [tail, head];
      };
      return {
        a,
        b,
        complete: () =>
          (full ??= complete().catch((error: unknown) => {
            full = undefined;
            throw error;
          })),
      };
    })();
    // Each planning pass reports the failure; a later pass retries (e.g. a dropped download).
    result.catch(() => {
      if (this.analysis?.result === result) this.analysis = null;
    });
    this.analysis = { key, controller, result, wake: () => settle.abort() };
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
      const edges = await analysis;
      let { a, b } = edges;
      const snapshotNow = async () => {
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
          return null;
        return {
          position: snapshot.position,
          spatial: snapshot.spatial_playback || snapshot.spatial_next,
        };
      };
      let snapshot = await snapshotNow();
      if (!snapshot) return;
      if (needsFullVocals(a, b, snapshot.position, mode, snapshot.spatial)) {
        [a, b] = await edges.complete();
        snapshot = await snapshotNow();
        if (!snapshot) return;
      }
      const { spatial } = snapshot;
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
