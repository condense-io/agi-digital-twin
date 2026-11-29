/**
 * Real SimController: compute-ahead in a Web Worker (in-process fallback for Node tests / no-Worker
 * environments), playback by interpolating the recorded columnar history.
 *
 *  - load():   simulates the whole scenario (truth 1 kHz ride / 100 Hz control → twin 100 Hz → 50 Hz frames).
 *  - inject(): re-runs the twin pass with the added fault (truth is cached in the engine); the playhead is kept.
 *  - clearFaults(): removes user faults AND the scenario's scripted fault (reload the scenario to restore it).
 *  - tick():   advances the playhead by dtWall × rate while playing and returns the interpolated frame.
 */
import type { FaultSpec, LoadOptions, ScenarioInfo, SimController, TrackGeometry, TwinEvent, TwinFrame } from '@/core/contracts';
import { runScenario, type SimRequest, type SimResult } from '@/core/engine';
import { frameAt } from '@/core/history';
import { SCENARIOS, scenarioInfo } from '@/core/scenarios';
import type { WorkerRequest, WorkerResponse } from './protocol';

export interface CreateSimOptions {
  /** Force (true) or forbid (false) the worker; default: use one when the environment has Worker. */
  worker?: boolean;
}

const MIN_RATE = 0.25;
const MAX_RATE = 16;
const NOTIFY_PERIOD_S = 0.1; // ≤ 10 Hz while playing

function canUseWorker(): boolean {
  return typeof Worker !== 'undefined' && typeof window !== 'undefined';
}

class RealSim implements SimController {
  readonly scenarios: ScenarioInfo[] = SCENARIOS.map((s) => ({ ...s }));
  scenarioId: string | null = null;
  seed = 1;
  playing = false;
  rate = 1;
  time = 0;

  private result: SimResult | null = null;
  private userFaults: FaultSpec[] = [];
  private scripted = true;
  private readonly listeners = new Set<() => void>();
  private frame: TwinFrame | null = null;
  private frameTime = Number.NaN;
  private notifyAcc = 0;
  private worker: Worker | null = null;
  private reqSeq = 0;
  private latestReq = 0;
  private readonly pending = new Map<number, { resolve: (r: SimResult) => void; reject: (e: Error) => void }>();
  private disposed = false;

  constructor(useWorker: boolean) {
    if (useWorker) {
      try {
        this.worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.onWorkerMessage(e.data);
        this.worker.onerror = (e) => this.onWorkerFailure(new Error(e.message || 'simulation worker error'));
      } catch {
        this.worker = null; // CSP / unsupported: fall back to in-process compute
      }
    }
  }

  // ── read-only state ──

  get duration(): number {
    if (this.result) return this.result.history.durationS;
    return this.scenarioId ? (this.scenarios.find((s) => s.id === this.scenarioId)?.durationS ?? 0) : 0;
  }

  get track(): TrackGeometry | null {
    return this.result?.track ?? null;
  }

  get events(): TwinEvent[] {
    return this.result?.history.events ?? [];
  }

  get faults(): FaultSpec[] {
    const scripted = this.scripted ? (this.result?.scriptedFaults ?? []) : [];
    return [...scripted, ...this.userFaults];
  }

  // ── lifecycle ──

  async load(scenarioId: string, seed?: number, opts?: LoadOptions): Promise<void> {
    scenarioInfo(scenarioId); // throws on unknown ids
    this.scenarioId = scenarioId;
    if (seed !== undefined && Number.isFinite(seed)) this.seed = Math.trunc(seed);
    this.userFaults = [];
    this.scripted = opts?.scripted ?? true;
    this.playing = false;
    this.time = 0;
    this.result = null;
    this.invalidateFrame();
    this.notify();
    await this.compute();
  }

  play(): void {
    if (this.result && this.time >= this.duration) this.time = 0;
    this.playing = true;
    this.notifyAcc = 0;
    this.invalidateFrame();
    this.notify();
  }

  pause(): void {
    this.playing = false;
    this.notify();
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    this.rate = Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
    this.notify();
  }

  seek(t: number): void {
    if (!Number.isFinite(t)) return;
    this.time = Math.min(Math.max(0, t), this.duration);
    this.invalidateFrame();
    this.notify();
  }

  inject(fault: FaultSpec): void {
    if (!this.scenarioId) return;
    this.userFaults = [...this.userFaults.filter((f) => f.id !== fault.id), { ...fault }];
    this.notify();
    void this.compute().catch(() => undefined);
  }

  clearFaults(): void {
    if (!this.scenarioId) return;
    this.userFaults = [];
    this.scripted = false;
    this.notify();
    void this.compute().catch(() => undefined);
  }

  tick(dtWall: number): TwinFrame | null {
    if (!this.result) return null;
    if (this.playing) {
      const dt = Math.max(0, Number.isFinite(dtWall) ? dtWall : 0);
      this.time = Math.min(this.duration, this.time + dt * this.rate);
      this.notifyAcc += dt;
      if (this.time >= this.duration) {
        this.playing = false;
        this.notifyAcc = 0;
        this.notify();
      } else if (this.notifyAcc >= NOTIFY_PERIOD_S) {
        this.notifyAcc = 0;
        this.notify();
      }
    }
    return this.frameNow();
  }

  current(): TwinFrame | null {
    return this.result ? this.frameNow() : null;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.playing = false;
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error('simulation disposed'));
    this.pending.clear();
    this.listeners.clear();
  }

  // ── internals ──

  private frameNow(): TwinFrame | null {
    const r = this.result;
    if (!r) return null;
    if (this.frame && this.frameTime === this.time) return this.frame;
    this.frame = frameAt(r.history, this.time, r.track);
    this.frameTime = this.time;
    return this.frame;
  }

  private invalidateFrame(): void {
    this.frame = null;
    this.frameTime = Number.NaN;
  }

  private request(): SimRequest {
    return { scenarioId: this.scenarioId!, seed: this.seed, faults: this.userFaults, scripted: this.scripted };
  }

  /** Run the simulation for the current request; the newest request wins. */
  private compute(): Promise<void> {
    if (this.disposed || !this.scenarioId) return Promise.resolve();
    const reqId = ++this.reqSeq;
    this.latestReq = reqId;
    const sim = this.request();
    const apply = (result: SimResult) => {
      if (this.disposed || reqId !== this.latestReq) return; // superseded
      this.result = result;
      this.time = Math.min(this.time, result.history.durationS);
      this.invalidateFrame();
      this.notify();
    };
    if (!this.worker) {
      try {
        apply(runScenario(sim));
        return Promise.resolve();
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
    return new Promise<SimResult>((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      const msg: WorkerRequest = { type: 'run', reqId, sim };
      this.worker!.postMessage(msg);
    }).then(apply);
  }

  private onWorkerMessage(msg: WorkerResponse): void {
    const p = this.pending.get(msg.reqId);
    if (!p) return;
    this.pending.delete(msg.reqId);
    if (msg.type === 'result') p.resolve(msg.result);
    else p.reject(new Error(msg.message));
  }

  /** The worker died (e.g. failed to load): finish pending work in-process and stay in-process. */
  private onWorkerFailure(err: Error): void {
    this.worker?.terminate();
    this.worker = null;
    const waiting = [...this.pending.entries()];
    this.pending.clear();
    for (const [, p] of waiting) {
      try {
        p.resolve(runScenario(this.request()));
      } catch {
        p.reject(err);
      }
    }
  }

  private notify(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        // a misbehaving subscriber must not break playback
      }
    }
  }
}

/** Create the real simulation controller (worker-backed in browsers). */
export function createSim(opts: CreateSimOptions = {}): SimController {
  return new RealSim(opts.worker ?? canUseWorker());
}
