/**
 * The twin for the expanded sensor suite. Same contract as the original channels (twin.ts): every channel has
 * a twin estimate from INDEPENDENT information, a residual, a RuleState stepped on each fresh sample, a health,
 * a diagnosis and a virtual substitute. The twin never reads truth beyond what a real twin knows: the map
 * (route, obstacles, landmarks), the map-matched pose, the weather (ambient), the BCM lamp commands and the
 * HV contactor (ignition) state.
 *
 *   rh.*        7-DOF ride model on the map's road + common-mode offset; left/right, front/rear and IMU agreement
 *   pedal.acc   inverse of the motor's torque lag on the measured inverter torque
 *   pedal.brk   measured brake pressure (only where the pressure is unambiguous)
 *   motor/inv   lumped thermal models on measured torque, speed and pack power
 *   cool.*      pump controller (measured module temps, pack power) → pump curve → inlet-temperature model
 *   bms.vmin/max mean cell voltage (pack voltage / 96) + a learned spread a + b·I
 *   hv.iso      R25·e^(−0.03·(T − 25)) with R25 learned while healthy
 *   uss.*       bracketing neighbours (a planar echo is linear across the bumper), kinematics, flat-line
 *   camera.fc   frame clock (30 fps) re-anchored while healthy;  radar.tgt  map landmarks in the field of view
 *   amb.temp    weather + bumper heat-soak model;  lv.batt  DC-DC set point (learned) and resting voltage
 */
import type { Health, ObstacleGeometry, TrackGeometry } from './contracts';
import { radarObjects, RadarTracker, USS_MOUNTS, type Pose2 } from './obstacles';
import type { RideModel } from './ride';
import type { RuleState } from './rules';
import { USS_MAX_RANGE, type ChannelSampler, type SensorDef } from './sensors';
import {
  coolantEquilibrium,
  inverterLossW,
  motorLossW,
  nodeStep,
  pumpCurve,
  pumpDutyCommand,
  slewDuty,
  soakEquilibrium,
  SOAK_TAU_S,
  THERMAL,
} from './thermal';
import { VEHICLE } from './vehicleSpec';

/** The slice of a twin.ts exposed channel this module works with (structural). */
export interface TwinChannel {
  def: SensorDef;
  sampler: ChannelSampler;
  rule: RuleState;
  twin: number | null;
  residual: number | null;
  health: Health;
  diag: 0 | 1 | 2 | 3;
  virtual: boolean;
}

export interface ExpandedTick {
  k: number;
  t: number;
  dt: number;
  ign: boolean;
  /** GEAR_CODE of the selected gear (R = 1). */
  gear: number;
  /** BCM lamp command bits (LAMP.*). */
  bcm: number;
  vTwin: number;
  /** Map-matched pose (shared with the twin by design). */
  pose: Pose2;
  twinRide: RideModel;
  /** Measured inverter torque (N·m) and motor speed (rpm), null when missing. */
  tq: number | null;
  rpm: number | null;
  /** Best pack current (A, > 0 = charging) and measured pack voltage (V). */
  packI: number;
  packV: number | null;
  /** Measured module temperatures (°C), null when missing. */
  modT: readonly (number | null)[];
  /** Brake line pressure the twin trusts (measured unless virtual), bar. */
  brakeBar: number | null;
  imuNormal: boolean;
  brakeNormal: boolean;
}

const LOW_BEAM = 1 << 0;
const BRAKE_LAMP = 1 << 3;
const GEAR_R = 1;
const RPM_TO_RAD = (2 * Math.PI) / 60;
const AUX_W = 800;

/** A reading this close to the max range is the transducer's 'no echo' (its noise never reaches 5 σ). */
const USS_NO_ECHO = 0.05;

const plausible = (c: TwinChannel, v: number | null) => v === null || !c.def.plaus || (v >= c.def.plaus[0] && v <= c.def.plaus[1]);

/** Rule evidence: the residual, pushed past the threshold when the reading itself is implausible. */
function evidence(c: TwinChannel, v: number | null, residual: number | null): number | null {
  if (v === null) return null;
  if (!plausible(c, v)) {
    const thr = c.rule.rule.threshold * 1.5;
    const r = residual ?? thr;
    return Math.abs(r) > thr ? r : (r < 0 ? -1 : 1) * thr;
  }
  return residual;
}

/** Counts consecutive identical samples (a noisy sensor never repeats itself for long). */
class FlatLine {
  private last = Number.NaN;
  n = 0;
  push(v: number | null) {
    if (v === null) return;
    this.n = v === this.last ? this.n + 1 : 0;
    this.last = v;
  }
}

/** Two-parameter recursive least squares with forgetting: y ≈ a + b·x. */
class Rls2 {
  a = 0;
  b = 0;
  private p00 = 1e-2;
  private p01 = 0;
  private p11 = 1e-6;
  n = 0;
  constructor(private readonly lambda: number) {}
  update(x: number, y: number) {
    const { p00, p01, p11 } = this;
    const k0n = p00 + p01 * x;
    const k1n = p01 + p11 * x;
    const den = this.lambda + k0n + x * k1n;
    const k0 = k0n / den;
    const k1 = k1n / den;
    const e = y - (this.a + this.b * x);
    this.a += k0 * e;
    this.b += k1 * e;
    // P = (P − k·φᵀP) / λ
    this.p00 = (p00 - k0 * k0n) / this.lambda;
    this.p01 = (p01 - k0 * k1n) / this.lambda;
    this.p11 = (p11 - k1 * k1n) / this.lambda;
    this.n++;
  }
  predict(x: number) {
    return this.a + this.b * x;
  }
}

export interface ExpandedChannels {
  rh: TwinChannel[];
  pedalAcc: TwinChannel;
  pedalBrk: TwinChannel;
  motorTemp: TwinChannel;
  invTemp: TwinChannel;
  coolTin: TwinChannel;
  coolFlow: TwinChannel;
  coolPump: TwinChannel;
  vmin: TwinChannel;
  vmax: TwinChannel;
  hvIso: TwinChannel;
  /** USS_MOUNTS order: r1–r4, f1–f4. */
  uss: TwinChannel[];
  camera: TwinChannel;
  radar: TwinChannel;
  amb: TwinChannel;
  lv: TwinChannel;
}

/** Ids whose AMBIGUOUS diagnosis may be refined later (the original channels keep their onset latch). */
export function isExpandedId(id: string): boolean {
  return EXPANDED_IDS.has(id);
}
const EXPANDED_IDS = new Set<string>([
  'rh.fl',
  'rh.fr',
  'rh.rl',
  'rh.rr',
  'pedal.acc',
  'pedal.brk',
  'motor.temp',
  'inv.temp',
  'cool.tin',
  'cool.flow',
  'cool.pump',
  'bms.vmin',
  'bms.vmax',
  'hv.iso',
  ...USS_MOUNTS.map((m) => m.id),
  'camera.fc',
  'radar.tgt',
  'amb.temp',
  'lv.batt',
]);

/** A short ring of samples, for "what did this read a second ago". */
class Ring {
  private readonly v: Float64Array;
  private i = 0;
  n = 0;
  constructor(size: number) {
    this.v = new Float64Array(size);
  }
  push(x: number) {
    this.v[this.i] = x;
    this.i = (this.i + 1) % this.v.length;
    this.n = Math.min(this.n + 1, this.v.length);
  }
  /** Oldest sample held. */
  oldest() {
    return this.n < this.v.length ? this.v[0]! : this.v[this.i]!;
  }
  full() {
    return this.n === this.v.length;
  }
}

/**
 * The expanded twin, stepped once per twin tick after the original channels (so it can use their health).
 * Rules step only on fresh samples of their own channel.
 */
export function createExpandedTwin(ch: ExpandedChannels, geo: TrackGeometry, tAmbC: number) {
  const TH = THERMAL;
  const tPe = tAmbC + TH.peCoolantRiseK;
  // ── ride height ──
  let rhCommon = 0;
  const rhRes = [0, 0, 0, 0];
  const rhFlat = [0, 1, 2, 3].map(() => new FlatLine());
  // ── pedals ──
  let tqPrev = Number.NaN;
  let tqRate = 0;
  let tqAt = 0;
  let pedalTwin = 0;
  let brkTwin = 0;
  // ── thermal ──
  let motT: number | null = null;
  let invT: number | null = null;
  const motFlat = new FlatLine();
  const invFlat = new FlatLine();
  // ── coolant ──
  let dutyTwin: number | null = null;
  let dutyOffset = 0;
  let pAvg = 0;
  let flowTwin: number | null = null;
  let tinTwin: number | null = null;
  // ── cells, isolation ──
  const lo = new Rls2(0.995);
  const hi = new Rls2(0.995);
  let r25: number | null = null;
  // ── ultrasonic ──
  const ussKin = new Float64Array(8).fill(USS_MAX_RANGE);
  const ussPrev = new Float64Array(8).fill(USS_MAX_RANGE);
  const ussFlat = USS_MOUNTS.map(() => new FlatLine());
  const ussHist = USS_MOUNTS.map(() => new Ring(11)); // 1 s at 10 Hz
  const travel = new Ring(101); // ego travel (m, signed) over the last second at 100 Hz
  let odo = 0;
  const ussBracket = new Uint8Array(8); // last sample: bracketed by consistent, static neighbours
  // ── camera, radar ──
  let camRef: number | null = null;
  let camT = 0;
  const objs = radarObjects(geo.landmarks ?? [], (geo.obstacles ?? []) as ObstacleGeometry[]);
  const tracker = new RadarTracker(objs.length);
  const seen = () => true;
  let radarHat = 0;
  // a single cycle's confirmation slip (a missed first detection) is not evidence: the rule sees the median of
  // the last three residuals
  const radarRes = [0, 0, 0];
  let radarN = 0;
  // ── ambient, 12 V ──
  let soak = soakEquilibrium(0);
  let vSet: number | null = null;
  let lvTwin: number | null = null;

  /** How far a transducer sits back from the bumper plane (outer ones follow the bumper curve), m. */
  const setback = USS_MOUNTS.map((m) => VEHICLE.length / 2 - Math.abs(m.z));
  /** Distance from the bumper plane: what a planar echo makes linear across the bumper. */
  const planeOf = (j: number, d: number) => d - setback[j]!;

  function stepUss(x: ExpandedTick) {
    // ego travel along the car's own +Z (reversing is negative)
    odo += x.vTwin * x.dt;
    travel.push(odo);
    const moved = travel.full() ? odo - travel.oldest() : 0;
    for (let bank = 0; bank < 2; bank++) {
      const base = bank * 4;
      // a static obstacle on this bank's side closes at the ego speed toward it: rear bank while reversing
      const toward = bank === 0 ? -moved : moved;
      for (let jj = 0; jj < 4; jj++) {
        const j = base + jj;
        const c = ch.uss[j]!;
        if (!c.sampler.fresh) continue;
        const v = c.sampler.value;
        if (v !== null) {
          ussHist[j]!.push(v);
          ussFlat[j]!.push(v);
        }
      }
      // neighbours usable for the adjacency check: healthy, echoing, and (if the car moves) closing on a
      // static obstacle at a plausible rate over the last second
      const ok = [false, false, false, false];
      for (let jj = 0; jj < 4; jj++) {
        const c = ch.uss[base + jj]!;
        const v = c.sampler.value;
        if (v === null || v >= USS_MAX_RANGE - USS_NO_ECHO || c.health !== 'NORMAL' || c.virtual) continue;
        const h = ussHist[base + jj]!;
        if (Math.abs(toward) > 0.25 && h.full()) {
          const dd = h.oldest() - v; // how much closer it got
          if (dd < 0.3 * toward || dd > 1.6 * toward + 0.1) continue; // not a static obstacle (or not ours)
        }
        ok[jj] = true;
      }
      for (let jj = 0; jj < 4; jj++) {
        const j = base + jj;
        const c = ch.uss[j]!;
        const xj = USS_MOUNTS[j]!.x;
        // leave-one-out least squares d = a + b·x through the usable neighbours (mount-plane distances)
        let n = 0;
        let sx = 0;
        let sy = 0;
        let sxx = 0;
        let sxy = 0;
        let left = false;
        let right = false;
        for (let ii = 0; ii < 4; ii++) {
          if (ii === jj || !ok[ii]) continue;
          const xi = USS_MOUNTS[base + ii]!.x;
          const yi = planeOf(base + ii, ch.uss[base + ii]!.sampler.value!);
          n++;
          sx += xi;
          sy += yi;
          sxx += xi * xi;
          sxy += xi * yi;
          if (xi > xj) left = true;
          if (xi < xj) right = true;
        }
        let pred: number | null = null;
        let consistent = false;
        if (n >= 2) {
          const den = n * sxx - sx * sx;
          const b = den > 1e-9 ? (n * sxy - sx * sy) / den : 0;
          const a = (sy - b * sx) / n;
          pred = a + b * xj + setback[j]!;
          // fit quality (one spare degree of freedom with three neighbours)
          let worst = 0;
          for (let ii = 0; ii < 4; ii++) {
            if (ii === jj || !ok[ii]) continue;
            const xi = USS_MOUNTS[base + ii]!.x;
            worst = Math.max(worst, Math.abs(planeOf(base + ii, ch.uss[base + ii]!.sampler.value!) - (a + b * xi)));
          }
          consistent = worst < 0.15;
        }
        const bracketed = pred !== null && consistent && left && right && pred < USS_MAX_RANGE - 0.4;
        // the kinematic estimate: dead-reckoned toward a static echo, re-anchored on agreeing samples
        const v = c.sampler.value;
        if (c.sampler.fresh && v !== null) {
          const prev = ussPrev[j]!;
          if (v >= USS_MAX_RANGE - USS_NO_ECHO) ussKin[j] = USS_MAX_RANGE;
          else if (prev >= USS_MAX_RANGE - USS_NO_ECHO || Math.abs(v - prev) > 0.3) ussKin[j] = v;
          else if (Math.abs(v - ussKin[j]!) < 0.05) ussKin[j] = v;
          ussPrev[j] = v;
        }
        ussBracket[j] = bracketed ? 1 : 0;
        c.twin = bracketed ? Math.min(USS_MAX_RANGE, pred!) : ussKin[j]!;
      }
      // dead reckoning between samples (static world): closer when moving toward this bank's side
      const step = (bank === 0 ? -x.vTwin : x.vTwin) * x.dt;
      for (let jj = 0; jj < 4; jj++) {
        const j = base + jj;
        if (ussKin[j]! < USS_MAX_RANGE) ussKin[j] = Math.max(0.15, ussKin[j]! - step);
      }
    }
    for (let j = 0; j < 8; j++) {
      const c = ch.uss[j]!;
      if (!c.sampler.fresh) continue;
      const v = c.sampler.value;
      c.residual = v === null || c.twin === null ? null : v - c.twin;
      let e: number | null;
      if (v === null) e = null;
      else if (!plausible(c, v)) e = evidence(c, v, c.residual);
      else if (ussFlat[j]!.n >= 25 && v < USS_MAX_RANGE - USS_NO_ECHO) e = 2 * c.rule.rule.threshold; // a noiseless echo
      else if (ussBracket[j]) e = Math.max(0, c.residual ?? 0); // only a reading that is too LONG is evidence
      else e = 0;
      c.rule.step(e);
    }
  }

  function step(x: ExpandedTick) {
    const { dt, ign } = x;

    // ── ride height: the ride model on the map's road, plus a slow common-mode offset (load, all corners) ──
    for (let i = 0; i < 4; i++) {
      const c = ch.rh[i]!;
      c.twin = x.twinRide.travel(i) * 1000 + rhCommon;
      if (!c.sampler.fresh) continue;
      const v = c.sampler.value;
      c.residual = v === null ? null : v - c.twin;
      rhRes[i] = c.residual ?? Number.NaN;
      rhFlat[i]!.push(v);
      // a frozen sensor repeats itself exactly: once suspect, that keeps the alarm (the residual of a stuck
      // reading passes through zero as the body settles)
      const latched = c.rule.state !== 'NORMAL' && rhFlat[i]!.n >= 25;
      c.rule.step(latched ? Math.sign(c.residual ?? 1) * 2 * c.rule.rule.threshold : evidence(c, v, c.residual));
    }
    if (ch.rh[0]!.sampler.fresh) {
      const ok = rhRes.filter((r, i) => Number.isFinite(r) && ch.rh[i]!.health === 'NORMAL').sort((a, b) => a - b);
      if (ok.length >= 3) rhCommon += ok[Math.floor(ok.length / 2)]! * (0.02 / 20);
    }

    // ── accelerator pedal: the driver's torque request, from the measured torque through the motor's lag ──
    if (x.tq !== null && x.tq !== tqPrev) {
      if (Number.isFinite(tqPrev)) tqRate += ((x.tq - tqPrev) / Math.max(0.05, x.t - tqAt) - tqRate) * 0.8;
      tqPrev = x.tq;
      tqAt = x.t;
    }
    {
      const c = ch.pedalAcc;
      const dir = x.gear === GEAR_R ? -1 : 1;
      // the request leads the torque by the motor lag (50 ms), and the 20 Hz sample is up to 50 ms old
      const req = x.tq === null ? 0 : dir * (x.tq + tqRate * (0.05 + 0.5 * Math.min(0.06, x.t - tqAt)));
      pedalTwin = Math.min(100, Math.max(0, (100 * req) / VEHICLE.motorTorqueNm));
      c.twin = pedalTwin;
      if (c.sampler.fresh) {
        const v = c.sampler.value;
        c.residual = v === null ? null : v - c.twin;
        c.rule.step(evidence(c, v, c.residual));
      }
    }

    // ── brake-pedal switch: the line pressure says pressed (> 3 bar) or released (< 0.5 bar) ──
    {
      const c = ch.pedalBrk;
      const p = x.brakeBar;
      if (p !== null) brkTwin = p > 1.0 ? 1 : 0;
      c.twin = brkTwin;
      if (c.sampler.fresh) {
        const v = c.sampler.value;
        c.residual = v === null ? null : v - c.twin;
        const clear = p !== null && x.brakeNormal && (p > 3 || p < 0.5);
        c.rule.step(!plausible(c, v) ? evidence(c, v, c.residual) : clear ? c.residual : null);
      }
    }

    // ── motor and inverter temperature: lumped models on measured torque, speed and pack power ──
    {
      const om = (x.rpm ?? 0) * RPM_TO_RAD;
      const pElec = x.packV !== null && ign ? -x.packV * x.packI - AUX_W : 0;
      if (motT !== null) motT = nodeStep(motT, motorLossW(x.tq ?? 0, om), tPe, TH.motor.capJPerK, TH.motor.rKPerW, dt);
      if (invT !== null) invT = nodeStep(invT, inverterLossW(pElec, ign), tPe, TH.inverter.capJPerK, TH.inverter.rKPerW, dt);
      for (const [c, flat, which] of [
        [ch.motorTemp, motFlat, 0],
        [ch.invTemp, invFlat, 1],
      ] as const) {
        if (!c.sampler.fresh) {
          c.twin = which === 0 ? motT : invT;
          continue;
        }
        const v = c.sampler.value;
        if (v !== null && plausible(c, v) && (which === 0 ? motT : invT) === null) {
          if (which === 0) motT = v;
          else invT = v;
        }
        c.twin = which === 0 ? motT : invT;
        flat.push(v);
        c.residual = v === null || c.twin === null ? null : v - c.twin;
        c.rule.step(evidence(c, v, c.residual));
      }
    }

    // ── battery coolant loop: the thermal manager's command → pump curve → inlet temperature ──
    {
      pAvg += (((x.packV !== null && ign ? -x.packV * x.packI : 0) / 1000 - pAvg) * dt) / TH.controller.avgTauS;
      let tMax = Number.NEGATIVE_INFINITY;
      for (const m of x.modT) if (m !== null) tMax = Math.max(tMax, m);
      const pump = ch.coolPump;
      const flow = ch.coolFlow;
      const tin = ch.coolTin;
      if (dutyTwin === null && pump.sampler.value !== null && plausible(pump, pump.sampler.value)) dutyTwin = pump.sampler.value;
      if (dutyTwin !== null && Number.isFinite(tMax)) dutyTwin = slewDuty(dutyTwin, pumpDutyCommand(tMax, pAvg, ign), dt);
      pump.twin = dutyTwin === null ? null : dutyTwin + dutyOffset;
      const pumpOk = pump.health === 'NORMAL' && !pump.virtual && pump.sampler.value !== null;
      const dutyBest = pumpOk ? pump.sampler.value! : (pump.twin ?? 0);
      const q = pumpCurve(dutyBest);
      if (flowTwin === null) flowTwin = q;
      else flowTwin += ((q - flowTwin) * dt) / TH.pump.tauS;
      flow.twin = flowTwin;
      if (tinTwin !== null) tinTwin += ((coolantEquilibrium(tAmbC, flowTwin) - tinTwin) * dt) / TH.coolant.tauS;
      if (pump.sampler.fresh) {
        const v = pump.sampler.value;
        pump.residual = v === null || pump.twin === null ? null : v - pump.twin;
        pump.rule.step(evidence(pump, v, pump.residual));
        // the controller model's slow offset (sensor biases on the module temperatures), learned while healthy
        if (pump.residual !== null && pump.rule.state === 'NORMAL') dutyOffset = Math.max(-8, Math.min(8, dutyOffset + pump.residual * (0.1 / 60)));
      }
      if (flow.sampler.fresh) {
        const v = flow.sampler.value;
        flow.residual = v === null ? null : v - flowTwin;
        flow.rule.step(evidence(flow, v, flow.residual));
      }
      if (tin.sampler.fresh) {
        const v = tin.sampler.value;
        if (tinTwin === null && v !== null && plausible(tin, v)) tinTwin = v;
        tin.twin = tinTwin;
        tin.residual = v === null || tinTwin === null ? null : v - tinTwin;
        tin.rule.step(evidence(tin, v, tin.residual));
      } else tin.twin = tinTwin;
    }

    // ── cell voltage extremes: the mean cell (pack voltage / 96) plus a learned spread a + b·I ──
    {
      const vMean = x.packV !== null ? x.packV / VEHICLE.pack.series : null;
      for (const [c, rls] of [
        [ch.vmin, lo],
        [ch.vmax, hi],
      ] as const) {
        if (vMean === null) continue;
        c.twin = vMean + (rls.n >= 5 ? rls.predict(x.packI) : 0);
        if (!c.sampler.fresh) continue;
        const v = c.sampler.value;
        c.residual = v === null ? null : v - c.twin;
        c.rule.step(evidence(c, v, c.residual));
        if (v !== null && plausible(c, v) && c.rule.state === 'NORMAL' && !c.virtual) rls.update(x.packI, v - vMean);
      }
    }

    // ── isolation resistance: R25 · e^(−0.03·(T − 25)), R25 learned while healthy ──
    {
      const c = ch.hvIso;
      let tm = 0;
      let nm = 0;
      for (const m of x.modT)
        if (m !== null) {
          tm += m;
          nm++;
        }
      const k = nm ? Math.exp(-0.03 * (tm / nm - 25)) : 1;
      c.twin = r25 === null ? null : r25 * k;
      if (c.sampler.fresh) {
        const v = c.sampler.value;
        if (r25 === null && v !== null && plausible(c, v) && v > 500) {
          r25 = v / k;
          c.twin = v;
        }
        c.residual = v === null || c.twin === null ? null : v - c.twin;
        c.rule.step(evidence(c, v, c.residual));
        if (v !== null && r25 !== null && c.rule.state === 'NORMAL' && plausible(c, v)) r25 += (v / k - r25) / 90;
      }
    }

    // ── parking sensors ──
    stepUss(x);

    // ── camera frame counter: the 30 fps frame clock, re-anchored on healthy samples ──
    {
      const c = ch.camera;
      if (ign) camT += dt;
      const v = c.sampler.value;
      if (camRef === null && v !== null && c.sampler.fresh) {
        camRef = v;
        camT = 0;
      }
      c.twin = camRef === null ? null : camRef + Math.floor(30 * camT);
      if (c.sampler.fresh) {
        c.residual = v === null || c.twin === null ? null : v - c.twin;
        c.rule.step(evidence(c, v, c.residual));
        if (v !== null && c.residual !== null && Math.abs(c.residual) <= 2 && c.rule.state === 'NORMAL') {
          camRef = v;
          camT = 0;
        }
      }
    }

    // ── radar: map landmarks and obstacles in the field of view, through the radar's own track management ──
    {
      const c = ch.radar;
      if (x.k % 5 === 0) {
        if (ign) radarHat = tracker.cycle(x.pose, objs, seen);
        else {
          tracker.reset();
          radarHat = 0;
        }
      }
      c.twin = radarHat;
      if (c.sampler.fresh) {
        const v = c.sampler.value;
        c.residual = v === null ? null : v - c.twin;
        if (c.residual !== null) radarRes[radarN++ % 3] = c.residual;
        const [a, b, d] = radarRes as [number, number, number];
        const med = Math.max(Math.min(a, b), Math.min(Math.max(a, b), d));
        c.rule.step(v === null ? null : !plausible(c, v) || radarN < 3 ? evidence(c, v, c.residual) : med);
      }
    }

    // ── ambient: the weather value plus the bumper's heat soak at low speed ──
    {
      const c = ch.amb;
      soak += ((soakEquilibrium(x.vTwin) - soak) * dt) / SOAK_TAU_S;
      c.twin = tAmbC + soak;
      if (c.sampler.fresh) {
        const v = c.sampler.value;
        c.residual = v === null ? null : v - c.twin;
        c.rule.step(evidence(c, v, c.residual));
      }
    }

    // ── 12 V: the DC-DC set point (learned) under the BCM's known loads, or the resting battery ──
    {
      const c = ch.lv;
      const v = c.sampler.value;
      if (vSet === null && ign && v !== null && c.sampler.fresh && plausible(c, v)) vSet = v;
      if (vSet !== null) {
        const loadA = (AUX_W + ((x.bcm & LOW_BEAM) !== 0 ? 110 : 0) + ((x.bcm & BRAKE_LAMP) !== 0 ? 12 : 0)) / vSet;
        const target = ign ? vSet - 0.003 * (loadA - 60) : 12.7;
        lvTwin = lvTwin === null ? target : lvTwin + ((target - lvTwin) * dt) / (ign ? 0.5 : 3);
      }
      c.twin = lvTwin;
      if (c.sampler.fresh) {
        c.residual = v === null || lvTwin === null ? null : v - lvTwin;
        c.rule.step(evidence(c, v, c.residual));
        if (ign && v !== null && vSet !== null && c.rule.state === 'NORMAL' && plausible(c, v)) vSet += (c.residual ?? 0) * (0.1 / 30);
      }
    }
  }

  /** 1 = SENSOR, 2 = PROCESS, 3 = AMBIGUOUS, or null when the id is not an expanded channel. */
  function diagnose(id: string): 0 | 1 | 2 | 3 | null {
    if (!EXPANDED_IDS.has(id)) return null;
    const all = [...ch.rh, ch.pedalAcc, ch.pedalBrk, ch.motorTemp, ch.invTemp, ch.coolTin, ch.coolFlow, ch.coolPump, ch.vmin, ch.vmax, ch.hvIso, ...ch.uss, ch.camera, ch.radar, ch.amb, ch.lv];
    const c = all.find((x) => x.def.id === id)!;
    if (!plausible(c, c.sampler.value)) return 1; // a physically impossible reading
    const quiet = (o: TwinChannel) => o.health === 'NORMAL' && Math.abs(o.residual ?? 0) < o.def.rule!.threshold / 2;
    if (id.startsWith('rh.')) {
      const others = ch.rh.filter((o) => o !== c);
      if (others.every(quiet)) return 1; // the other corners respond as the ride model predicts
      if (others.filter((o) => Math.abs(o.residual ?? 0) > o.def.rule!.threshold / 2).length >= 2) return 2; // the road (or load) really differs
      return 3;
    }
    if (id.startsWith('uss.')) return ussBracket[ch.uss.indexOf(c)] || ussFlat[ch.uss.indexOf(c)]!.n >= 25 ? 1 : 3;
    switch (id) {
      case 'pedal.acc':
      case 'pedal.brk':
      case 'camera.fc':
      case 'radar.tgt':
        return 1; // the reference (torque, pressure, frame clock, map) is independent and healthy
      case 'motor.temp':
      case 'inv.temp': {
        const other = id === 'motor.temp' ? ch.invTemp : ch.motorTemp;
        const flat = id === 'motor.temp' ? motFlat : invFlat;
        if (flat.n >= 20) return 1;
        if (Math.abs(other.residual ?? 0) > other.def.rule!.threshold / 2 && Math.sign(other.residual ?? 0) === Math.sign(c.residual ?? 0)) return 2; // the cooling really differs
        return quiet(other) ? 1 : 3;
      }
      case 'cool.flow':
        if (Math.abs(ch.coolTin.residual ?? 0) > 1) return 2; // the coolant temperature says the flow really changed
        return ch.coolPump.health === 'NORMAL' ? 1 : 3;
      case 'cool.pump':
        return quiet(ch.coolFlow) ? 1 : 3;
      case 'cool.tin':
        return quiet(ch.coolFlow) && quiet(ch.coolPump) ? 3 : 2;
      case 'bms.vmin':
      case 'bms.vmax':
        return quiet(id === 'bms.vmin' ? ch.vmax : ch.vmin) ? 1 : 3;
      case 'hv.iso':
        return (c.sampler.value ?? 1e9) < 200 ? 2 : 3;
      case 'amb.temp':
        return quiet(ch.coolTin) ? 1 : 3;
      case 'lv.batt':
        return 3;
      default:
        return 3;
    }
  }

  return { step, diagnose };
}
