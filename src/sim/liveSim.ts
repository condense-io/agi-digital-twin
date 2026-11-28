/**
 * Live twin source: a SimController that follows ONE live vehicle instead of a scripted scenario.
 *
 *  - load():  seeds a rolling history buffer from /api/vehicles/:id/telemetry (last 15 min) plus the
 *             latest payload, then polls /api/vehicles/:id every 2 s (paused while the tab is hidden,
 *             exponential backoff on errors).
 *  - motion:  samples arrive ~9 s apart, so between them a lightweight model (src/core/live/model.ts)
 *             runs speed / steering targets through closed-form kinematics; at every sample it predicts,
 *             measures the innovation (the residual, see `corrections`) and corrects (scalar Kalman gain).
 *  - pose:    wheelSpin from the four wheel speeds, steer = steering-wheel angle / 15.5, wheelLift from
 *             suspension travel (0.6×, clamped ±7 cm), pitch / roll from longitudinal / lateral
 *             acceleration (0.008 and 0.0149 rad per m/s²), lamps from the lamp signals (reverse lamp
 *             when the gear code is negative), mode from speed + gear, battery from SoC / power /
 *             current / temperature. `physical` = the last sample as reported, `twin` = the model.
 *  - sensors: the live diagnostics rows (src/core/live/diagnostics.ts) plus the raw live channels.
 *  - track:   a closed cyber loop; distance is integrated from speed.
 *  - time:    0 = the first sample received (originEpochS); `duration` is the live edge (grows with
 *             wall time). Playing at the edge follows live; seek() replays anywhere inside the buffer
 *             (the oldest 10 % is dropped past maxSamples, without moving the car).
 *  - inject(): what-if faults applied to the incoming live channels (bias, zero, stuck, drift, …).
 *
 * INTEGRATION NOTE (TwinPage is owned by another workstream, so it is not wired here):
 *   1. src/sim/index.ts:  export { createLiveSim, isLiveVehicleId } from './liveSim';
 *   2. src/pages/twin/TwinPage.tsx, in the effect that creates the controller, replace
 *        const s = createSim();
 *      with
 *        const live = new URLSearchParams(window.location.search).get('live');
 *        const s = live && isLiveVehicleId(live) ? createLiveSim(live) : createSim();
 *      Everything else already works: clampToSim() picks the single "Live · <id>" scenario, so
 *      s.load('live-<id>') runs, seek / rate / play behave as for recorded scenarios, and the frames
 *      carry the same TwinFrame shape. Optional: show `sim.status` (live / stale / error) in the HUD.
 */
import type {
  CarPose,
  FaultSpec,
  Health,
  LampState,
  ScenarioInfo,
  SensorGroup,
  SensorReading,
  SimController,
  TellTaleId,
  TellTaleState,
  TrackGeometry,
  TwinEvent,
  TwinFrame,
} from '@/core/contracts';
import { TELL_TALES } from '@/core/contracts';
import { evaluateChecks, lateralFromSteering, withFreshness, type DiagnosticRow, type EvaluatedChecks } from '@/core/live/diagnostics';
import { assimilate, attitudeTargets, evaluate, initialKnot, knotIndexAt, liftTargets, roadWheelRad, yawRateDps, WHEEL_RADIUS_M, type Knot } from '@/core/live/model';
import type { LiveSample } from '@/core/live/sample';
import { buildLiveLoop, sampleLoop } from '@/core/live/track';
import { VEHICLE_ID_RE } from '@/core/live/vss';
import { VEHICLE } from '@/core/vehicleSpec';
import { describeLiveError, fetchTelemetry, fetchVehicle } from '@/data/live/api';
import { driveModeOf, gearToTwin, vssToSample } from '@/data/live/mapper';
import { Poller, type PollStatus, type VisibilitySource } from '@/data/live/poll';
import type { VehicleLatest } from '@/data/live/types';

export interface LiveSimOptions {
  /** Wall clock, ms (default Date.now). */
  clock?: () => number;
  /** Latest-sample poll period, ms (default 2000). */
  pollMs?: number;
  /** History seeded from /telemetry on load, s (default 900). */
  historyS?: number;
  historyLimit?: number;
  /** Buffer cap, samples (default 2000 ≈ 5 h at 9 s). */
  maxSamples?: number;
  /** Tab visibility (default: the document's; null = always visible). */
  visibility?: VisibilitySource | null;
}

/** One data-assimilation step: the model's prediction at a sample vs the measurement. */
export interface LiveCorrection {
  /** Producer time, epoch s. */
  t: number;
  /** Model time, s. */
  tau: number;
  predictedKmh: number;
  measuredKmh: number;
  /** measured − predicted, km/h. */
  residualKmh: number;
  gain: number;
}

/** How the first knot of a rebuild starts: an existing knot reused as is, or a fresh one continuing s / spin. */
type Seed = { knot?: Knot; carry?: { s: number; spin0: [number, number, number, number] } };

const MIN_RATE = 0.25;
const MAX_RATE = 16;
const NOTIFY_PERIOD_S = 0.1;
const DIAG_WINDOW = 40; // samples per diagnostics evaluation
const MAX_EVENTS = 400;
const DEG = Math.PI / 180;

export const isLiveVehicleId = (id: string): boolean => VEHICLE_ID_RE.test(id);
export const liveScenarioId = (id: string) => `live-${id}`;

const isNum = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

// ── what-if faults on live channels ──

type Field = { get(s: LiveSample): number | null; set(s: LiveSample, v: number | null): void };
const field = (key: 'speedKmh' | 'accelLong' | 'accelLat' | 'accelVert' | 'steeringDeg' | 'gear' | 'powerKw' | 'currentA' | 'efficiencyKmPerKwh' | 'coolantFlowLpm' | 'pumpDuty' | 'battTempC'): Field => ({
  get: (s) => s[key],
  set: (s, v) => {
    s[key] = v;
  },
});
const quad = (key: 'wheelKmh' | 'travelM', i: number, scale = 1): Field => ({
  get: (s) => (s[key][i] === null ? null : s[key][i]! * scale),
  set: (s, v) => {
    s[key][i] = v === null ? null : v / scale;
  },
});
const pct = (key: 'soc' | 'pumpDuty'): Field => ({
  get: (s) => (s[key] === null ? null : s[key]! * 100),
  set: (s, v) => {
    s[key] = v === null ? null : v / 100;
  },
});
const lamp = (key: 'brake' | 'lowBeam' | 'hazard'): Field => ({
  get: (s) => (s[key] === null ? null : s[key] ? 1 : 0),
  set: (s, v) => {
    s[key] = v === null ? null : v >= 0.5;
  },
});

/** Fault targets → the live channel they perturb (units as shown in the sensor rows). */
const FAULT_FIELDS: Record<string, Field> = {
  'veh.speed': field('speedKmh'),
  'speed.model': field('speedKmh'),
  'ws.fl': quad('wheelKmh', 0),
  'ws.fr': quad('wheelKmh', 1),
  'ws.rl': quad('wheelKmh', 2),
  'ws.rr': quad('wheelKmh', 3),
  sas: field('steeringDeg'),
  'imu.ax': field('accelLong'),
  'imu.ay': field('accelLat'),
  'imu.az': field('accelVert'),
  'rh.fl': quad('travelM', 0, 100),
  'rh.fr': quad('travelM', 1, 100),
  'rh.rl': quad('travelM', 2, 100),
  'rh.rr': quad('travelM', 3, 100),
  'bms.soc': pct('soc'),
  'bms.pack': field('battTempC'),
  'bms.eff': field('efficiencyKmPerKwh'),
  'cool.flow': field('coolantFlowLpm'),
  'cool.pump': pct('pumpDuty'),
  motor: field('powerKw'),
  inverter: field('currentA'),
  gear: field('gear'),
  'lamp.brake': lamp('brake'),
  'lamp.brake_l': lamp('brake'),
  'lamp.low': lamp('lowBeam'),
  'lamp.hazard': lamp('hazard'),
};

const pnum = (f: FaultSpec, key: string): number | undefined => {
  const v = f.params?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

function cloneSample(s: LiveSample): LiveSample {
  return { ...s, wheelKmh: [...s.wheelKmh], travelM: [...s.travelM] };
}

/** Apply the active faults to one sample (pure; `history` supplies the value held by 'stuck'). */
export function applyLiveFaults(s: LiveSample, tau: number, faults: readonly FaultSpec[], heldAt: (f: FaultSpec, fld: Field) => number | null): LiveSample {
  let out: LiveSample | null = null;
  for (const f of faults) {
    const fld = FAULT_FIELDS[f.target];
    if (!fld) continue;
    if (tau < f.atS || (f.durationS !== undefined && tau > f.atS + f.durationS)) continue;
    out ??= cloneSample(s);
    const v = fld.get(out);
    let next: number | null = v;
    switch (f.kind) {
      case 'zero':
        next = 0;
        break;
      case 'bias':
        next = v === null ? null : v + (pnum(f, 'value') ?? 5);
        break;
      case 'drift':
        next = v === null ? null : v + (pnum(f, 'rate') ?? 0.1) * (tau - f.atS);
        break;
      case 'spike':
        next = v === null ? null : v + (pnum(f, 'value') ?? 20);
        break;
      case 'stuck':
        next = pnum(f, 'value') ?? heldAt(f, fld) ?? v;
        break;
      case 'defaultValue':
        next = pnum(f, 'value') ?? 0;
        break;
      case 'dirStuck':
        next = v === null ? null : -Math.abs(v);
        break;
      case 'noiseBurst': {
        // deterministic pseudo-noise so replays are reproducible
        const phase = Math.sin(tau * 12.9898 + f.atS * 78.233) * 43758.5453;
        next = v === null ? null : v + (phase - Math.floor(phase) - 0.5) * 2 * (pnum(f, 'factor') ?? 3);
        break;
      }
      case 'dropout':
      case 'nan':
      case 'offline':
      case 'open':
        next = null;
        break;
      case 'latency':
        break; // samples are already ~9 s apart; latency is not observable here
    }
    fld.set(out, next);
  }
  return out ?? s;
}

// ── sensor rows ──

interface ChannelDef {
  id: string;
  label: string;
  group: SensorGroup;
  unit: string;
}
const CHANNELS: readonly ChannelDef[] = [
  { id: 'speed.model', label: 'Speed (twin model)', group: 'chassis', unit: 'km/h' },
  { id: 'imu.ax', label: 'Longitudinal accel', group: 'imu', unit: 'm/s²' },
  { id: 'imu.ay', label: 'Lateral accel', group: 'imu', unit: 'm/s²' },
  { id: 'imu.az', label: 'Vertical accel', group: 'imu', unit: 'm/s²' },
  { id: 'rh.fl', label: 'Suspension travel FL', group: 'chassis', unit: 'cm' },
  { id: 'rh.fr', label: 'Suspension travel FR', group: 'chassis', unit: 'cm' },
  { id: 'rh.rl', label: 'Suspension travel RL', group: 'chassis', unit: 'cm' },
  { id: 'rh.rr', label: 'Suspension travel RR', group: 'chassis', unit: 'cm' },
  { id: 'motor', label: 'Motor power', group: 'powertrain', unit: 'kW' },
  { id: 'inverter', label: 'Motor current', group: 'powertrain', unit: 'A' },
  { id: 'cool.pump', label: 'Coolant pump duty', group: 'battery', unit: '%' },
  { id: 'bms.eff', label: 'Efficiency', group: 'battery', unit: 'km/kWh' },
  { id: 'lamp.brake_l', label: 'Brake lamp', group: 'body', unit: 'on/off' },
  { id: 'lamp.low', label: 'Low beam', group: 'body', unit: 'on/off' },
  { id: 'lamp.hazard', label: 'Hazard lamps', group: 'body', unit: 'on/off' },
];

const onOff = (b: boolean | null) => (b === null ? null : b ? 1 : 0);

/** Tell-tales this source can judge; the rest are NOT_AVAILABLE (no such signal in the live feed). */
function tellTalesFrom(rows: readonly DiagnosticRow[]): Record<TellTaleId, TellTaleState> {
  const out = {} as Record<TellTaleId, TellTaleState>;
  for (const id of TELL_TALES) out[id] = 'NOT_AVAILABLE';
  const by = new Map(rows.map((r) => [r.id, r]));
  const lampOf = (ids: string[], red = false): TellTaleState => {
    let st: TellTaleState = 'OFF';
    for (const id of ids) {
      const r = by.get(id);
      if (!r) continue;
      if (r.health === 'ALARM') return red && r.diagnosis === 'PROCESS' ? 'RED' : 'YELLOW';
      if (r.health === 'STALE' || r.health === 'NO_DATA') st = 'NOT_AVAILABLE';
    }
    return st;
  };
  const set = (id: string, st: TellTaleState) => {
    if ((TELL_TALES as readonly string[]).includes(id)) out[id as TellTaleId] = st;
  };
  set('ABS', lampOf(['ws.fl', 'ws.fr', 'ws.rl', 'ws.rr', 'veh.speed']));
  set('STR', lampOf(['sas']));
  set('ESC', lampOf(['sas', 'rh.roll']));
  set('BAT', lampOf(['bms.soc']));
  set('BTEMP', lampOf(['bms.pack', 'cool.flow'], true));
  set('LAMP', lampOf(['lamp.brake']));
  set('SUSP', lampOf(['rh.roll']));
  const link = by.get('link');
  set('NET', link?.health === 'STALE' ? 'YELLOW' : link?.health === 'NO_DATA' ? 'NOT_AVAILABLE' : 'OFF');
  return out;
}

// ── the controller ──

class LiveSim implements SimController {
  readonly scenarios: ScenarioInfo[];
  scenarioId: string | null = null;
  readonly seed = 0;
  playing = false;
  rate = 1;
  time = 0;
  readonly track: TrackGeometry = buildLiveLoop();

  private samples: LiveSample[] = []; // raw (unfaulted), sorted by t
  private knots: Knot[] = [];
  private checks: EvaluatedChecks[] = [];
  private t0: number | null = null;
  private userFaults: FaultSpec[] = [];
  private eventLog: TwinEvent[] = [];
  private readonly listeners = new Set<() => void>();
  private poller: Poller<VehicleLatest> | null = null;
  private unsubPoller: (() => void) | null = null;
  private lastPolled: VehicleLatest | null = null;
  private lastStatus: PollStatus = 'idle';
  private clockOffsetS = 0;
  private following = true;
  private version = 0;
  private cache: { time: number; version: number; frame: TwinFrame | null } | null = null;
  private notifyAcc = 0;
  private disposed = false;
  private loadCtrl: AbortController | null = null;
  private readonly clock: () => number;

  constructor(
    readonly vehicleId: string,
    private readonly opts: LiveSimOptions,
  ) {
    this.clock = opts.clock ?? (() => Date.now());
    this.scenarios = [
      {
        id: liveScenarioId(vehicleId),
        title: `Live · ${vehicleId}`,
        description: `Follows ${vehicleId}'s live telemetry (~9 s samples), with a continuous model between samples and twin cross-checks.`,
        durationS: 0,
      },
    ];
  }

  // ── read-only state ──

  /** Server-clock now, epoch s. */
  private nowS(): number {
    return this.clock() / 1000 + this.clockOffsetS;
  }

  /** The live edge on the model clock. */
  private edge(): number {
    if (this.t0 === null || !this.knots.length) return 0;
    return Math.max(this.knots[this.knots.length - 1]!.tau, this.nowS() - this.t0);
  }

  get duration(): number {
    return this.edge();
  }

  get events(): TwinEvent[] {
    return this.eventLog;
  }

  get faults(): FaultSpec[] {
    return [...this.userFaults];
  }

  /** Polling status of the live feed. */
  get status(): PollStatus {
    return this.poller?.getState().status ?? this.lastStatus;
  }

  /** Producer time (epoch s) of the model clock's origin; null before the first sample. */
  get originEpochS(): number | null {
    return this.t0;
  }

  /** Every assimilation step in the buffer (the residual at each correction). */
  get corrections(): LiveCorrection[] {
    const out: LiveCorrection[] = [];
    for (const k of this.knots) {
      if (k.residualKmh === null || k.predictedKmh === null || this.t0 === null) continue;
      out.push({ t: this.t0 + k.tau, tau: k.tau, predictedKmh: k.predictedKmh, measuredKmh: k.predictedKmh + k.residualKmh, residualKmh: k.residualKmh, gain: k.gain });
    }
    return out;
  }

  /** Number of buffered samples. */
  get sampleCount(): number {
    return this.samples.length;
  }

  // ── lifecycle ──

  async load(scenarioId: string): Promise<void> {
    if (scenarioId !== this.scenarios[0]!.id) throw new Error(`unknown live scenario: ${scenarioId}`);
    this.scenarioId = scenarioId;
    this.stopPolling();
    this.loadCtrl?.abort();
    const ctrl = new AbortController();
    this.loadCtrl = ctrl;
    this.samples = [];
    this.t0 = null;
    this.playing = false;
    this.time = 0;
    this.following = true;
    this.rebuild();
    this.notify();

    const historyS = this.opts.historyS ?? 900;
    const [hist, latest] = await Promise.allSettled([
      fetchTelemetry(this.vehicleId, { since: this.clock() / 1000 - historyS, limit: this.opts.historyLimit ?? 400 }, ctrl.signal),
      fetchVehicle(this.vehicleId, ctrl.signal),
    ]);
    if (this.disposed || ctrl.signal.aborted) return;
    const fresh: LiveSample[] = [];
    if (hist.status === 'fulfilled') {
      this.clockOffsetS = hist.value.now - this.clock() / 1000;
      for (const r of hist.value.rows) fresh.push(vssToSample(r.vss, r.ts));
    }
    if (latest.status === 'fulfilled') {
      this.clockOffsetS = latest.value.now - this.clock() / 1000;
      this.lastPolled = latest.value;
      fresh.push(vssToSample(latest.value.vss, latest.value.ts));
    }
    this.lastStatus = latest.status === 'fulfilled' || hist.status === 'fulfilled' ? 'live' : 'error';
    this.setSamples(fresh);
    this.time = this.edge();
    this.startPolling();
    this.notify();
  }

  play(): void {
    if (this.time >= this.edge() - 0.05) this.following = true;
    this.playing = true;
    this.notifyAcc = 0;
    this.notify();
  }

  pause(): void {
    this.playing = false;
    this.following = false;
    this.notify();
  }

  /** Jump to the live edge (and follow it while playing). */
  goLive(): void {
    this.time = this.edge();
    this.following = true;
    this.notify();
  }

  /** Poll the latest sample now. */
  refresh(): void {
    this.poller?.refresh();
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    this.rate = Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
    this.notify();
  }

  seek(t: number): void {
    if (!Number.isFinite(t)) return;
    const first = this.knots[0]?.tau ?? 0;
    const edge = this.edge();
    this.time = Math.min(Math.max(first, t), edge);
    this.following = this.time >= edge - 0.05;
    this.notify();
  }

  inject(fault: FaultSpec): void {
    if (!this.scenarioId) return;
    this.userFaults = [...this.userFaults.filter((f) => f.id !== fault.id), { ...fault }];
    this.rebuild();
    this.notify();
  }

  clearFaults(): void {
    if (!this.userFaults.length) return;
    this.userFaults = [];
    this.rebuild();
    this.notify();
  }

  tick(dtWall: number): TwinFrame | null {
    if (!this.knots.length) return null;
    if (this.playing) {
      const dt = Math.max(0, Number.isFinite(dtWall) ? dtWall : 0);
      const edge = this.edge();
      if (this.following) this.time = edge;
      else {
        this.time = Math.min(edge, this.time + dt * this.rate);
        if (this.time >= edge - 1e-3) this.following = true;
      }
      this.notifyAcc += dt;
      if (this.notifyAcc >= NOTIFY_PERIOD_S) {
        this.notifyAcc = 0;
        this.notify();
      }
    }
    return this.frameAt(this.time);
  }

  current(): TwinFrame | null {
    return this.frameAt(this.time);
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
    this.loadCtrl?.abort();
    this.stopPolling();
    this.listeners.clear();
  }

  // ── data ingestion ──

  private startPolling() {
    if (this.disposed) return;
    const poller = new Poller<VehicleLatest>({
      fetcher: (signal) => fetchVehicle(this.vehicleId, signal),
      intervalMs: this.opts.pollMs ?? 2000,
      dataTime: (d) => d.ts,
      serverTime: (d) => d.now,
      clock: this.clock,
      visibility: this.opts.visibility,
      describeError: describeLiveError,
    });
    this.poller = poller;
    this.unsubPoller = poller.subscribe(() => {
      const st = poller.getState();
      this.clockOffsetS = st.clockOffsetS;
      const d = st.data;
      if (d && d !== this.lastPolled) {
        this.lastPolled = d;
        this.ingest(vssToSample(d.vss, d.ts));
      } else if (st.status !== this.lastStatus) this.notify();
      this.lastStatus = st.status;
    });
    poller.start();
  }

  private stopPolling() {
    this.unsubPoller?.();
    this.unsubPoller = null;
    this.poller?.stop();
    if (this.poller) this.lastStatus = 'idle';
    this.poller = null;
  }

  private setSamples(list: readonly LiveSample[]) {
    const sorted = [...list].filter((s) => Number.isFinite(s.t)).sort((a, b) => a.t - b.t);
    const dedup: LiveSample[] = [];
    for (const s of sorted) if (!dedup.length || s.t > dedup[dedup.length - 1]!.t) dedup.push(s);
    // over the cap: drop the oldest 10 % at once, so trimming (and its full rebuild) is rare
    const cap = this.opts.maxSamples ?? 2000;
    this.samples = dedup.length > cap ? dedup.slice(dedup.length - Math.max(1, Math.floor(cap * 0.9))) : dedup;
    if (this.t0 === null && this.samples.length) this.t0 = this.samples[0]!.t;
    // a trim keeps the surviving knots' state exactly, so the car never moves
    const first = this.samples[0];
    this.rebuild(first ? this.knots.find((k) => k.sample.t === first.t) : undefined);
  }

  /** Add one sample (normally the newest: O(1) assimilation; out-of-order ones trigger a rebuild). */
  private ingest(s: LiveSample) {
    const last = this.samples[this.samples.length - 1];
    if (last && s.t <= last.t) {
      if (this.samples.some((x) => x.t === s.t)) return;
      this.setSamples([...this.samples, s]);
      this.notify();
      return;
    }
    if (this.t0 === null) {
      this.setSamples([s]);
      this.time = this.edge();
      this.notify();
      return;
    }
    this.samples.push(s);
    const cap = this.opts.maxSamples ?? 2000;
    if (this.samples.length > cap) {
      this.setSamples(this.samples);
    } else {
      this.appendKnot(this.samples.length - 1);
      this.bump();
    }
    if (this.following) this.time = this.edge();
    this.notify();
  }

  /** Recompute every knot, check and event from the buffered samples (faults change, reorder, trim). */
  /**
   * Recompute knots, checks and events from the buffered samples. `exact` (a trim) reuses the surviving
   * first knot as is; otherwise (faults changed, out-of-order sample) the first knot keeps its distance
   * and wheel spin so the car does not jump.
   */
  private rebuild(exact?: Knot) {
    const first = this.samples[0];
    const old0 = this.knots[0];
    const seed: Seed | undefined =
      exact && first && exact.sample.t === first.t
        ? { knot: exact }
        : old0 && first && old0.sample.t === first.t
          ? { carry: { s: old0.s, spin0: old0.spin0 } }
          : undefined;
    this.knots = [];
    this.checks = [];
    this.eventLog = [];
    for (let i = 0; i < this.samples.length; i++) this.appendKnot(i, i === 0 ? seed : undefined);
    this.bump();
  }

  private faulted(i: number): LiveSample {
    const s = this.samples[i]!;
    if (!this.userFaults.length || this.t0 === null) return s;
    const tau = s.t - this.t0;
    return applyLiveFaults(s, tau, this.userFaults, (f, fld) => {
      // 'stuck' holds the raw value of the last sample at or before the onset
      for (let j = i; j >= 0; j--) {
        const p = this.samples[j]!;
        if (p.t - this.t0! <= f.atS) return fld.get(p);
      }
      return fld.get(s);
    });
  }

  private appendKnot(i: number, seed?: Seed) {
    const t0 = this.t0!;
    const s = this.faulted(i);
    const tau = s.t - t0;
    const prev = this.knots[this.knots.length - 1];
    const knot = prev ? assimilate(prev, s, tau) : (seed?.knot ?? initialKnot(s, tau, seed?.carry));
    this.knots.push(knot);
    const window: LiveSample[] = [];
    for (let j = Math.max(0, this.knots.length - DIAG_WINDOW); j < this.knots.length; j++) window.push(this.knots[j]!.sample);
    const ev = evaluateChecks(window);
    const prevChecks = this.checks[this.checks.length - 1];
    this.checks.push(ev);
    this.logEvents(knot, prev, ev, prevChecks);
  }

  private logEvents(k: Knot, prev: Knot | undefined, ev: EvaluatedChecks, prevEv: EvaluatedChecks | undefined) {
    const push = (e: TwinEvent) => {
      this.eventLog.push(e);
      if (this.eventLog.length > MAX_EVENTS) this.eventLog.splice(0, this.eventLog.length - MAX_EVENTS);
    };
    if (prev && k.tau - prev.tau > 60) {
      push({ t: k.tau, kind: 'gap', id: 'link', message: `No samples for ${Math.round(k.tau - prev.tau)} s; the model coasted on dead reckoning.` });
    }
    const before = new Map((prevEv?.rows ?? []).map((r) => [r.id, r.health] as const));
    for (const r of ev.rows) {
      const from: Health = before.get(r.id) ?? 'NO_DATA';
      if (from === r.health || (!prevEv && r.health === 'NORMAL') || r.health === 'NO_DATA') continue;
      push({ t: k.tau, kind: 'rule', id: r.id, from, to: r.health, severity: r.health === 'ALARM' ? 'high' : r.health === 'PENDING' ? 'medium' : 'low', message: r.explanation });
    }
    if (prev) {
      const m0 = driveModeOf(gearToTwin(prev.sample.gear, prev.sample.speedKmh), prev.v * 3.6);
      const m1 = driveModeOf(gearToTwin(k.sample.gear, k.sample.speedKmh), k.v * 3.6);
      if (m0 !== m1) push({ t: k.tau, kind: 'mode', id: 'mode', from: m0, to: m1, message: `${m0.toLowerCase()} → ${m1.toLowerCase()}` });
    }
  }

  private bump() {
    this.version++;
    this.cache = null;
    this.scenarios[0]!.durationS = this.knots.length ? this.knots[this.knots.length - 1]!.tau : 0;
  }

  // ── frames ──

  private frameAt(tau: number): TwinFrame | null {
    if (!this.knots.length || this.t0 === null) return null;
    const c = this.cache;
    if (c && c.time === tau && c.version === this.version) return c.frame;
    const frame = this.buildFrame(tau);
    this.cache = { time: tau, version: this.version, frame };
    return frame;
  }

  private buildFrame(tauIn: number): TwinFrame {
    const t0 = this.t0!;
    const ki = Math.max(0, knotIndexAt(this.knots, tauIn));
    const k = this.knots[ki]!;
    const tau = Math.max(tauIn, k.tau);
    const m = evaluate(k, tau);
    const smp = k.sample;
    const pos = sampleLoop(this.track, m.s);

    const gear = gearToTwin(smp.gear, smp.speedKmh);
    const speedKmh = m.v * 3.6;
    const mode = driveModeOf(gear, speedKmh);
    const lamps: LampState = {
      low: smp.lowBeam ?? false,
      high: false,
      drl: true,
      brake: smp.brake ?? false,
      reverse: gear === 'R',
      indicatorL: smp.hazard ?? false,
      indicatorR: smp.hazard ?? false,
      hazard: smp.hazard ?? false,
    };
    const shared = { x: pos.x, z: pos.z, yaw: pos.yaw, hover: VEHICLE.hover };
    const swMeas = isNum(smp.steeringDeg) ? smp.steeringDeg : m.steeringDeg;
    const att = attitudeTargets(smp);
    const physical: CarPose = {
      ...shared,
      heave: 0,
      pitch: att.pitch,
      roll: att.roll,
      wheelLift: liftTargets(smp.travelM, [0, 0, 0, 0]),
      wheelSpin: m.spin,
      steer: roadWheelRad(swMeas),
      steeringWheel: swMeas * DEG,
      lamps,
    };
    const roll = m.s / WHEEL_RADIUS_M;
    const twin: CarPose = {
      ...shared,
      heave: 0,
      pitch: m.pitch,
      roll: m.roll,
      wheelLift: m.lift,
      wheelSpin: [roll, roll, roll, roll],
      steer: roadWheelRad(m.steeringDeg),
      steeringWheel: m.steeringDeg * DEG,
      lamps: { ...lamps },
    };

    const diag = withFreshness(this.checks[ki]!, t0 + tau);
    const stale = diag[diag.length - 1]!.health === 'STALE';
    const channel = (def: ChannelDef, measured: number | null, twinV: number | null = null, residual: number | null = null): SensorReading => ({
      id: def.id,
      label: def.label,
      group: def.group,
      unit: def.unit,
      measured,
      twin: twinV,
      residual,
      health: measured === null ? 'NO_DATA' : stale ? 'STALE' : 'NORMAL',
      virtual: false,
    });
    const lat = isNum(smp.accelLat) ? smp.accelLat : null;
    const latTwin = lateralFromSteering(speedKmh, m.steeringDeg);
    const curTwin = isNum(smp.powerKw) ? (smp.powerKw * 1000) / 400 : null;
    const ch = CHANNELS;
    const sensors: SensorReading[] = [
      ...diag,
      channel(ch[0]!, smp.speedKmh, speedKmh, k.residualKmh),
      channel(ch[1]!, smp.accelLong, m.a),
      channel(ch[2]!, lat, latTwin, lat === null ? null : lat - latTwin),
      channel(ch[3]!, smp.accelVert),
      ...[0, 1, 2, 3].map((i) => channel(ch[4 + i]!, smp.travelM[i] === null ? null : smp.travelM[i]! * 100)),
      channel(ch[8]!, smp.powerKw),
      channel(ch[9]!, smp.currentA, curTwin, curTwin === null || smp.currentA === null ? null : smp.currentA - curTwin),
      channel(ch[10]!, smp.pumpDuty === null ? null : smp.pumpDuty * 100),
      channel(ch[11]!, smp.efficiencyKmPerKwh),
      channel(ch[12]!, onOff(smp.brake)),
      channel(ch[13]!, onOff(smp.lowBeam)),
      channel(ch[14]!, onOff(smp.hazard)),
    ];

    const powerKw = smp.powerKw ?? 0;
    const current = smp.currentA ?? (powerKw * 1000) / 400;
    return {
      t: tau,
      s: m.s,
      physical,
      twin,
      mode,
      gear,
      speedKmh,
      accel: { long: smp.accelLong ?? 0, lat: lat ?? 0, vert: smp.accelVert ?? 0 },
      yawRateDps: yawRateDps(m.v, m.steeringDeg),
      steeringWheelDeg: m.steeringDeg,
      brakeBar: smp.brake ? Math.min(120, Math.max(0, -(smp.accelLong ?? 0) * 10)) : 0,
      battery: {
        soc: smp.soc ?? 0,
        packV: current !== 0 && powerKw !== 0 ? (powerKw * 1000) / current : 400,
        packA: -current,
        powerKw,
        tMaxC: smp.battTempC ?? 0,
      },
      sensors,
      tellTales: tellTalesFrom(diag),
      nextFeature: null,
    };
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

export type LiveSimController = SimController & {
  readonly vehicleId: string;
  readonly status: PollStatus;
  readonly corrections: LiveCorrection[];
  readonly sampleCount: number;
  readonly originEpochS: number | null;
  goLive(): void;
  refresh(): void;
};

/** A SimController following one live vehicle (`id` like V001 or SIM-003). */
export function createLiveSim(id: string, opts: LiveSimOptions = {}): LiveSimController {
  if (!isLiveVehicleId(id)) throw new Error('invalid live vehicle id');
  return new LiveSim(id, opts);
}
