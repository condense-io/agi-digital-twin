/**
 * Truth vehicle model (SYNTHETIC). Never seen by the twin directly: the twin only receives sensor
 * samples derived from this history.
 *
 *  - Driver: mission phases (park / drive / hold / reverse) with gear dwell; a PI speed controller with
 *    preview tracks a speed plan built from zone holds, curve caps v ≤ √(a_y,max/κ), bump crossing caps,
 *    and forward/backward acceleration limits (peak 1.04 m/s², the MIDC peak).
 *  - Longitudinal: m_eff·v̇ = F_motor − F_brake − F_roll − F_aero (flat grid: grade 0); regen blending.
 *  - Lateral: the car follows the centre line (also when reversing): a_y = v²κ, r = v·κ, δ = atan(L·κ).
 *  - Ride: 7-DOF model at 1 kHz, road input per wheel track through a 0.2 m tyre-enveloping filter.
 *  - Wheels: signed per-corner speed (yaw-compensated, steered fronts) integrated into cumulative spin.
 *  - BCM lamps, powertrain → pack (I > 0 = charging, as pack_model.py).
 * Time is k / rate from integer step counts, never accumulated.
 */
import type { Gear } from './contracts';
import { PackModel } from './battery';
import { obstacleSegments, radarObjects, RadarTracker, ussRange, USS_MOUNTS, type Pose2 } from './obstacles';
import { G, LX, RideModel } from './ride';
import { rngStream } from './rng';
import type { MissionPhase, ScenarioDef } from './scenarios';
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
import { LANE_LEFT, LANE_RIGHT } from './track';
import { VEHICLE } from './vehicleSpec';

export const PHYS_HZ = 1000;
export const TRUTH_HZ = 100;
const SUB = PHYS_HZ / TRUTH_HZ;

export const POWERTRAIN = {
  mEff: VEHICLE.mass * 1.04, // includes rotating inertia
  gearEff: 0.97,
  etaDrive: 0.9, // motor + inverter, motoring
  etaRegen: 0.88, // motor + inverter, generating
  brakeGainNPerBar: 152, // total friction-brake force per bar of line pressure
  motorTau: 0.05,
  brakeTau: 0.08,
  regenFadeLo: 1.0,
  regenFadeHi: 3.0,
  holdBar: 18,
  rho: 1.2,
  auxW: 800,
  lampCurrentA: 0.42,
  /** Cold inflation pressures FL, FR, RL, RR (kPa), illustrative. */
  pressureColdKpa: [230, 230, 220, 220] as readonly number[],
  tyreTau: 400,
  tyreHeatPerMps: 1.0,
  radiusPerPressure: 0.03,
} as const;

export const GEAR_CODE = { P: 0, R: 1, N: 2, D: 3 } as const;
export const GEAR_OF: readonly Gear[] = ['P', 'R', 'N', 'D'];

/** Lamp bit field (shared by truth, twin and the recorded history). */
export const LAMP = {
  low: 1 << 0,
  high: 1 << 1,
  drl: 1 << 2,
  brake: 1 << 3,
  reverse: 1 << 4,
  indicatorL: 1 << 5,
  indicatorR: 1 << 6,
  hazard: 1 << 7,
  brakeL: 1 << 8,
  brakeR: 1 << 9,
} as const;

const HALF_WB = VEHICLE.wheelbase / 2;
const R0 = VEHICLE.wheelRadius;

/** Wheel rolling speed factor relative to the reference (mid-wheelbase) speed. */
export function wheelKinFactor(i: number, kappa: number): number {
  const lat = 1 - kappa * LX[i]!;
  return i < 2 ? lat * Math.sqrt(1 + VEHICLE.wheelbase * VEHICLE.wheelbase * kappa * kappa) : lat;
}

export function rollingResistance(v: number): number {
  return VEHICLE.crr * VEHICLE.mass * G * Math.tanh(v / 0.1) + 0.5 * POWERTRAIN.rho * VEHICLE.cdA * v * Math.abs(v);
}

/** Recorded truth at TRUTH_HZ (index k ↔ t = k / TRUTH_HZ). */
export class TruthHistory {
  readonly hz = TRUTH_HZ;
  readonly s: Float64Array;
  readonly v: Float64Array;
  readonly ax: Float32Array;
  readonly ay: Float32Array;
  readonly yawRate: Float32Array;
  readonly kappa: Float32Array;
  readonly delta: Float32Array;
  readonly heave: Float32Array;
  readonly pitch: Float32Array;
  readonly roll: Float32Array;
  /** Body vertical acceleration, pitch rate, roll rate: means over the preceding 10 ms (IMU-like). */
  readonly az: Float32Array;
  readonly pitchRate: Float32Array;
  readonly rollRate: Float32Array;
  readonly lift: Float32Array[];
  readonly omega: Float32Array[];
  readonly spin: Float64Array[];
  readonly motorOmega: Float32Array;
  readonly motorTorque: Float32Array;
  readonly brakeBar: Float32Array;
  readonly gear: Uint8Array;
  readonly lamps: Uint16Array;
  readonly ignition: Uint8Array;
  readonly packI: Float32Array;
  readonly packV: Float32Array;
  readonly soc: Float32Array;
  readonly modT: Float32Array[];
  readonly tyreP: Float32Array[];
  // ── expanded sensor suite (additive) ──
  /** Suspension travel per corner, m (+ = extension), sprung minus unsprung. */
  readonly travel: Float32Array[];
  /** Accelerator pedal, % (the driver's traction torque request), and the brake-pedal switch (0/1). */
  readonly pedalAcc: Float32Array;
  readonly brakeSwitch: Uint8Array;
  /** Motor stator and inverter temperatures, °C. */
  readonly motorT: Float32Array;
  readonly invT: Float32Array;
  /** Battery coolant loop: pump duty %, flow L/min, inlet temperature °C. */
  readonly pumpDuty: Float32Array;
  readonly coolFlow: Float32Array;
  readonly coolTin: Float32Array;
  /** Lowest / highest cell terminal voltage, V. */
  readonly cellMin: Float32Array;
  readonly cellMax: Float32Array;
  /** HV isolation resistance, kΩ. */
  readonly isoKohm: Float32Array;
  /** Ultrasonic ranges, m, in USS_MOUNTS order (r1–r4, f1–f4). */
  readonly uss: Float32Array[];
  /** Front radar static-target count (with misses and clutter) and the camera's frame counter. */
  readonly radarCount: Float32Array;
  readonly camCount: Float64Array;
  /** Ambient sensor (bumper) temperature, °C, and 12 V battery voltage, V. */
  readonly ambT: Float32Array;
  readonly lvV: Float32Array;

  constructor(readonly n: number) {
    const f32 = () => new Float32Array(n);
    this.s = new Float64Array(n);
    this.v = new Float64Array(n);
    this.ax = f32();
    this.ay = f32();
    this.yawRate = f32();
    this.kappa = f32();
    this.delta = f32();
    this.heave = f32();
    this.pitch = f32();
    this.roll = f32();
    this.az = f32();
    this.pitchRate = f32();
    this.rollRate = f32();
    this.lift = [f32(), f32(), f32(), f32()];
    this.omega = [f32(), f32(), f32(), f32()];
    this.spin = [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    this.motorOmega = f32();
    this.motorTorque = f32();
    this.brakeBar = f32();
    this.gear = new Uint8Array(n);
    this.lamps = new Uint16Array(n);
    this.ignition = new Uint8Array(n);
    this.packI = f32();
    this.packV = f32();
    this.soc = f32();
    this.modT = Array.from({ length: VEHICLE.pack.modules }, f32);
    this.tyreP = [f32(), f32(), f32(), f32()];
    this.travel = [f32(), f32(), f32(), f32()];
    this.pedalAcc = f32();
    this.brakeSwitch = new Uint8Array(n);
    this.motorT = f32();
    this.invT = f32();
    this.pumpDuty = f32();
    this.coolFlow = f32();
    this.coolTin = f32();
    this.cellMin = f32();
    this.cellMax = f32();
    this.isoKohm = f32();
    this.uss = Array.from({ length: USS_MOUNTS.length }, f32);
    this.radarCount = f32();
    this.camCount = new Float64Array(n);
    this.ambT = f32();
    this.lvV = f32();
  }

  get durationS(): number {
    return (this.n - 1) / this.hz;
  }

  /** First time (s) at or after `afterS` that the brake line pressure exceeds `bar` (null if never). */
  brakeAbove(bar: number, afterS = 0): number | null {
    for (let k = Math.max(0, Math.ceil(afterS * this.hz)); k < this.n; k++) if (this.brakeBar[k]! > bar) return k / this.hz;
    return null;
  }

  /** First time (s) at or after `afterS` that gear `code` is engaged (null if never). */
  gearEngaged(code: number, afterS = 0): number | null {
    for (let k = Math.max(0, Math.ceil(afterS * this.hz)); k < this.n; k++) if (this.gear[k] === code) return k / this.hz;
    return null;
  }

  /** First time the front axle reaches arc length sTarget while moving forward (interpolated). */
  frontAxleReaches(sTarget: number): number | null {
    for (let k = 1; k < this.n; k++) {
      const a = this.s[k - 1]! + HALF_WB;
      const b = this.s[k]! + HALF_WB;
      if (a < sTarget && b >= sTarget) return (k - 1 + (sTarget - a) / (b - a)) / this.hz;
    }
    return null;
  }
}

const smooth01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** Speed plan along a drive / reverse phase: v(d), a(d) over distance travelled d. */
export class SpeedProfile {
  readonly n: number;
  readonly ds: number;
  readonly length: number;
  readonly v: Float32Array;
  readonly a: Float32Array;

  /**
   * `stopDecel` (m/s², opt-in): plan the phase's stop at this firm deceleration instead of the comfort
   * profile (≤ 1 m/s²). Undefined keeps the comfort profile exactly.
   */
  constructor(def: ScenarioDef, sStart: number, sEnd: number, vMaxKmh?: number, stopDecel?: number) {
    const dir = sEnd >= sStart ? 1 : -1;
    this.length = Math.abs(sEnd - sStart);
    const n = Math.max(2, Math.ceil(this.length / 0.25) + 1);
    const ds = this.length / (n - 1) || 0.25;
    this.n = n;
    this.ds = ds;
    const cap = new Float32Array(n);
    const track = def.track;
    for (let i = 0; i < n; i++) {
      const si = sStart + dir * i * ds;
      let c = (vMaxKmh ?? zoneSpeed(def, si)) / 3.6;
      let kmax = 0;
      for (let x = -2; x <= 4; x++) kmax = Math.max(kmax, Math.abs(track.kappaAt(si + dir * x)));
      if (kmax > 1e-4) c = Math.min(c, Math.sqrt(def.aLatMax / kmax));
      for (const cp of def.caps) if (si >= cp.s0 && si <= cp.s1) c = Math.min(c, cp.vKmh / 3.6);
      cap[i] = c;
    }
    const v = new Float32Array(n);
    const aAcc = (u: number) => (dir > 0 ? Math.max(0.55, 1.04 - 0.0324 * u) : 0.5);
    const aDec = stopDecel !== undefined && stopDecel > 0 ? () => stopDecel : (u: number) => Math.min(1.0, 0.3 + 0.45 * u);
    v[0] = 0;
    for (let i = 0; i < n - 1; i++) v[i + 1] = Math.min(cap[i + 1]!, Math.sqrt(v[i]! * v[i]! + 2 * aAcc(v[i]!) * ds));
    v[n - 1] = 0;
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i]!, Math.sqrt(v[i + 1]! * v[i + 1]! + 2 * aDec(v[i + 1]!) * ds));
    const a = new Float32Array(n);
    for (let i = 0; i < n - 1; i++) a[i] = (v[i + 1]! * v[i + 1]! - v[i]! * v[i]!) / (2 * ds);
    a[n - 1] = a[n - 2] ?? 0;
    this.v = v;
    this.a = a;
  }

  private interp(arr: Float32Array, d: number): number {
    if (d <= 0) return arr[0]!;
    const u = d / this.ds;
    if (u >= this.n - 1) return 0;
    const i = Math.floor(u);
    return arr[i]! + (arr[i + 1]! - arr[i]!) * (u - i);
  }

  vAt(d: number): number {
    return this.interp(this.v, d);
  }

  aAt(d: number): number {
    return this.interp(this.a, d);
  }
}

export function zoneSpeed(def: ScenarioDef, s: number): number {
  for (const z of def.zones) if (s >= z.s0 && s < z.s1) return z.vKmh;
  return def.defaultVKmh;
}

/** Turns that get the indicator: > 30° of heading change within 40 m (R < 76 m) and > 30° overall. */
function signalledTurns(def: ScenarioDef) {
  return def.track.turns.filter((t) => Math.abs(t.angleDeg) > 30 && t.radius < 76);
}

/** Run the truth simulation for the whole scenario. */
export function simulateTruth(def: ScenarioDef): TruthHistory {
  const n = Math.round(def.info.durationS * TRUTH_HZ) + 1;
  const h = new TruthHistory(n);
  const P = POWERTRAIN;
  const dt = 1 / PHYS_HZ;
  const dtc = 1 / TRUTH_HZ;
  const track = def.track;
  const profile = track.profile;
  const turns = signalledTurns(def);
  const ride = new RideModel();
  const pack = new PackModel(rngStream(def.seed, 'truth:pack'), def.soc0, def.ambient.tAmbC);
  const rngAux = rngStream(def.seed, 'truth:aux');
  const auxPhase = rngAux.uniform(0, 2 * Math.PI);
  const auxAmp = rngAux.uniform(60, 140);
  const rngTyre = rngStream(def.seed, 'truth:tyre');
  const pCold = P.pressureColdKpa.map((p) => p + rngTyre.uniform(-3, 3));
  const tAmb = def.ambient.tAmbC;
  const tyreT = [tAmb, tAmb, tAmb, tAmb];
  const tyreP = [...pCold];
  const rEff: number[] = [R0, R0, R0, R0];
  const fTracMax = (VEHICLE.motorTorqueNm * VEHICLE.gearRatio * P.gearEff) / R0;

  // ── expanded sensor suite (own RNG streams: nothing above draws differently) ──
  const X = expandedTruthState(def, tAmb);

  // Vehicle state.
  let s = def.startS;
  let v = 0;
  let ax = 0;
  let torque = 0;
  let pBrake = 0;
  let gear: number = GEAR_CODE.P;
  let ignition = true;
  const spin = [0, 0, 0, 0];
  const omega = [0, 0, 0, 0];
  const road = new Float64Array(4);
  // Previous-tick body states: the IMU channels record interval MEANS (an IMU integrates over its sample
  // period, so short breaker impacts do not alias into the 100 Hz stream).
  let vzPrev = 0;
  let thPrev = 0;
  let phPrev = 0;

  // Driver state.
  let phaseIdx = 0;
  let phaseT0 = 0;
  type Sub = 'shift' | 'go' | 'done';
  let sub = 'go' as Sub;
  let subT0 = 0;
  let prof: SpeedProfile | null = null;
  let profStart = 0;
  let dir = 1;
  let integ = 0;
  let aCmd = 0;
  let tCmd = 0;
  let pCmd = 0;

  // BCM state.
  let decelLatch = false;
  let brakeLamp = false;
  let brakeHold = 0;
  let signalTurn = -1;

  const phaseAt = (i: number): MissionPhase => def.phases[Math.min(i, def.phases.length - 1)]!;
  const enterPhase = (i: number, t: number) => {
    phaseIdx = i;
    phaseT0 = t;
    subT0 = t;
    integ = 0;
    aCmd = 0;
    prof = null;
    const ph = phaseAt(i);
    if (ph.kind === 'drive') sub = gear === GEAR_CODE.D ? 'go' : 'shift';
    else if (ph.kind === 'reverse') sub = gear === GEAR_CODE.R ? 'go' : 'shift';
    else sub = 'go';
  };
  const nextPhase = (t: number) => {
    if (phaseIdx < def.phases.length - 1) enterPhase(phaseIdx + 1, t);
  };
  enterPhase(0, 0);

  for (let k = 0; k < n; k++) {
    const t = k / TRUTH_HZ;
    const ph = phaseAt(phaseIdx);
    const standstill = Math.abs(v) < 0.01;

    // ── driver / controller (100 Hz) ──
    if (ph.kind === 'park') {
      tCmd = 0;
      if (gear !== GEAR_CODE.P) {
        pCmd = P.holdBar;
        if (t - subT0 >= 0.4 && standstill) gear = GEAR_CODE.P;
      } else {
        pCmd = 0;
      }
      ignition = ph.ignition ?? true;
      if (ph.durationS !== undefined && t - phaseT0 >= ph.durationS && gear === GEAR_CODE.P) nextPhase(t);
    } else if (ph.kind === 'hold') {
      tCmd = 0;
      pCmd = P.holdBar;
      ignition = true;
      if (t - phaseT0 >= ph.durationS && standstill) nextPhase(t);
    } else {
      ignition = true;
      const want = ph.kind === 'drive' ? GEAR_CODE.D : GEAR_CODE.R;
      if (sub === 'shift') {
        tCmd = 0;
        pCmd = P.holdBar;
        if (gear !== want) {
          if (t - subT0 >= 0.4 && standstill) {
            gear = want;
            subT0 = t;
          }
        } else if (t - subT0 >= (want === GEAR_CODE.R ? 0.8 : 0.6)) {
          sub = 'go';
        }
      }
      if (sub === 'go') {
        // opt-in firm stop (drive phases with stopDecel): a firm deceleration, a deeper PI floor and a
        // quicker pedal (25 m/s³). Undefined everywhere else, which keeps the comfort driver exactly.
        const firm = ph.kind === 'drive' ? ph.stopDecel : undefined;
        if (!prof) {
          dir = want === GEAR_CODE.D ? 1 : -1;
          profStart = s;
          prof = new SpeedProfile(def, s, ph.toS, ph.kind === 'reverse' ? ph.vMaxKmh : undefined, firm);
          integ = 0;
        }
        const u = dir * v;
        const d = dir * (s - profStart);
        // preview: 0.3 s ahead on the plan (a firm stop's brake bites sooner: 0.1 s)
        const dP = d + Math.max(u, 0) * (firm ? 0.1 : 0.3);
        const vr = prof.vAt(dP);
        const ar = prof.aAt(dP);
        const e = vr - u;
        // No integration while the footbrake still holds the car (avoids a lurch on brake release).
        if (!(standstill && pBrake > 2)) integ = clamp(integ + e * dtc, -2, 2);
        const aMax = dir > 0 ? Math.max(0.55, 1.04 - 0.0324 * u) + 0.05 : 0.6;
        const aDes = clamp(ar + 0.8 * e + 0.2 * integ, firm ? -(firm + 1.5) : -2.5, aMax);
        // jerk ≤ 3 m/s³ (a firm stop's brake application: 25 m/s³, only once the plan calls for braking)
        aCmd += clamp(aDes - aCmd, firm && aDes < -1.5 ? -0.25 : -0.03, 0.03);
        const fReq = P.mEff * aCmd + rollingResistance(u);
        let fMotor: number;
        let fFric = 0;
        if (fReq >= 0) {
          fMotor = Math.min(fReq, fTracMax, (VEHICLE.motorPowerKw * 1000) / Math.max(u, 1));
        } else {
          const need = -fReq;
          const fade = smooth01((u - P.regenFadeLo) / (P.regenFadeHi - P.regenFadeLo));
          const regenAvail =
            want === GEAR_CODE.D ? Math.min(fTracMax, (VEHICLE.regenPowerKw * 1000) / Math.max(u, 0.5)) * fade : 0;
          const fRegen = Math.min(need, regenAvail);
          fFric = need - fRegen;
          fMotor = -fRegen;
        }
        tCmd = (dir * fMotor * R0) / (VEHICLE.gearRatio * P.gearEff);
        pCmd = fFric / P.brakeGainNPerBar;
        const remaining = prof.length - d;
        if (remaining < 0.05 || (remaining < 0.6 && u < 0.25 && prof.vAt(d) < 0.5)) {
          sub = 'done';
          aCmd = 0;
        }
      }
      if (sub === 'done') {
        // Comfort stop: squeeze the pedal progressively (≈ 12 bar/s) up to the holding pressure.
        tCmd = 0;
        pCmd = Math.min(P.holdBar, Math.max(pCmd, 2) + 12 * dtc);
        if (standstill) nextPhase(t);
      }
    }

    // ── BCM lamps (100 Hz) ──
    let bits = 0;
    if (ignition) {
      if (def.ambient.night) bits |= LAMP.low;
      bits |= LAMP.drl;
      const decel = Math.abs(v) > 0.3 ? -ax * Math.sign(v) : 0;
      if (decel >= 1.3) decelLatch = true;
      else if (decel < 0.7) decelLatch = false;
      const raw = pBrake > 2 || decelLatch;
      if (raw) {
        brakeLamp = true;
        brakeHold = 0.3;
      } else if (brakeLamp) {
        brakeHold -= dtc;
        if (brakeHold <= 0) brakeLamp = false;
      }
      if (brakeLamp) bits |= LAMP.brake | LAMP.brakeL | LAMP.brakeR;
      if (gear === GEAR_CODE.R) bits |= LAMP.reverse;
      // Indicators: 2.5 s ahead of a signalled turn (also when reversing into the bay), latched
      // until the car has driven out of the turn (the stalk cancels as the steering returns).
      const dSig = Math.abs(v) * 2.5 + 0.5;
      if (signalTurn >= 0) {
        const T = turns[signalTurn]!;
        const done = gear === GEAR_CODE.R ? s < T.s0 + 1 : gear === GEAR_CODE.D ? s > T.s1 - 1 : true;
        if (done) signalTurn = -1;
      }
      if (signalTurn < 0) {
        for (let i = 0; i < turns.length; i++) {
          const T = turns[i]!;
          const fwd = gear === GEAR_CODE.D && s + HALF_WB >= T.s0 - dSig && s <= T.s1 - 1;
          const rev = gear === GEAR_CODE.R && s - HALF_WB <= T.s1 + dSig && s >= T.s0 + 1;
          if (fwd || rev) {
            signalTurn = i;
            break;
          }
        }
      }
      if (signalTurn >= 0) bits |= turns[signalTurn]!.dir > 0 ? LAMP.indicatorL : LAMP.indicatorR;
    } else {
      brakeLamp = false;
      signalTurn = -1;
    }

    // ── powertrain → pack ──
    const omegaM = (VEHICLE.gearRatio * (omega[0]! + omega[1]!)) / 2;
    const pMech = torque * omegaM;
    const pElec = pMech >= 0 ? pMech / P.etaDrive : pMech * P.etaRegen;
    const pAux = ignition ? P.auxW + auxAmp * Math.sin((2 * Math.PI * t) / 45 + auxPhase) : 0;
    const packI = ignition ? pack.currentForPower(pElec + pAux) : 0;

    // ── record state at t_k ──
    const kap = track.kappaAt(s);
    h.s[k] = s;
    h.v[k] = v;
    h.ax[k] = ax;
    h.ay[k] = v * v * kap;
    h.yawRate[k] = v * kap;
    h.kappa[k] = kap;
    h.delta[k] = Math.atan(VEHICLE.wheelbase * kap);
    h.heave[k] = ride.heaveAtOrigin();
    h.pitch[k] = ride.th;
    h.roll[k] = ride.ph;
    h.az[k] = k === 0 ? 0 : (ride.vz - vzPrev) / dtc;
    h.pitchRate[k] = k === 0 ? 0 : (ride.th - thPrev) / dtc;
    h.rollRate[k] = k === 0 ? 0 : (ride.ph - phPrev) / dtc;
    vzPrev = ride.vz;
    thPrev = ride.th;
    phPrev = ride.ph;
    for (let i = 0; i < 4; i++) {
      h.lift[i]![k] = ride.zu[i]!;
      h.omega[i]![k] = omega[i]!;
      h.spin[i]![k] = spin[i]!;
      h.tyreP[i]![k] = tyreP[i]!;
    }
    h.motorOmega[k] = omegaM;
    h.motorTorque[k] = torque;
    h.brakeBar[k] = pBrake;
    h.gear[k] = gear;
    h.lamps[k] = bits;
    h.ignition[k] = ignition ? 1 : 0;
    h.packI[k] = packI;
    h.packV[k] = pack.terminalVoltage(packI);
    h.soc[k] = pack.meanSoc();
    for (let m = 0; m < pack.temp.length; m++) h.modT[m]![k] = pack.temp[m]!;
    X.record(h, k, t, s, v, ride, pack, packI, ignition, Math.max(0, dir * tCmd), pBrake);

    if (k === n - 1) break;

    // ── physics substeps (1 kHz) ──
    for (let j = 0; j < SUB; j++) {
      torque += ((tCmd - torque) * dt) / P.motorTau;
      pBrake += ((pCmd - pBrake) * dt) / P.brakeTau;
      if (pBrake < 0) pBrake = 0;
      let vNew: number;
      if (gear === GEAR_CODE.P) {
        vNew = 0;
      } else {
        const fDrive = (torque * VEHICLE.gearRatio * P.gearEff) / R0 - rollingResistance(v);
        const fB = P.brakeGainNPerBar * pBrake;
        if (v === 0) {
          vNew = Math.abs(fDrive) <= fB ? 0 : ((fDrive - Math.sign(fDrive) * fB) / P.mEff) * dt;
        } else {
          vNew = v + ((fDrive - Math.sign(v) * fB) / P.mEff) * dt;
          if (vNew * v < 0 && fB > 0) vNew = 0;
        }
      }
      ax = (vNew - v) / dt;
      v = vNew;
      s += v * dt;
      const kp = track.kappaAt(s);
      road[0] = profile.height(LANE_LEFT, s + HALF_WB);
      road[1] = profile.height(LANE_RIGHT, s + HALF_WB);
      road[2] = profile.height(LANE_LEFT, s - HALF_WB);
      road[3] = profile.height(LANE_RIGHT, s - HALF_WB);
      ride.step(dt, road, ax, v * v * kp);
      for (let i = 0; i < 4; i++) {
        const w = (v * wheelKinFactor(i, kp)) / rEff[i]!;
        omega[i] = w;
        spin[i] = spin[i]! + w * dt;
      }
    }
    pack.step(packI, dtc);
    for (let i = 0; i < 4; i++) {
      const tEq = tAmb + P.tyreHeatPerMps * Math.abs(v);
      tyreT[i] = tyreT[i]! + ((tEq - tyreT[i]!) * dtc) / P.tyreTau;
      tyreP[i] = (pCold[i]! * (273.15 + tyreT[i]!)) / (273.15 + tAmb);
      rEff[i] = R0 * (1 - P.radiusPerPressure * (1 - tyreP[i]! / pCold[i]!));
    }
    X.advance(dtc, v, torque, omegaM, pElec, pAux, pack, ignition, bits);
  }
  return h;
}

/**
 * Truth for the expanded sensor suite: lumped motor / inverter temperatures, the battery coolant loop, cell
 * voltage extremes, isolation resistance, ultrasonic ranges to the scenario's obstacles, the front radar's
 * static-target count, the camera frame counter, the bumper ambient sensor and the 12 V rail. Recorded at
 * t_k, advanced over the step like the pack. Every random draw comes from its own named stream.
 */
function expandedTruthState(def: ScenarioDef, tAmb: number) {
  const TH = THERMAL;
  const rngTh = rngStream(def.seed, 'truth:thermal');
  const motCap = TH.motor.capJPerK * rngTh.uniform(0.95, 1.05);
  const motR = TH.motor.rKPerW * rngTh.uniform(0.95, 1.05);
  const invCap = TH.inverter.capJPerK * rngTh.uniform(0.95, 1.05);
  const invR = TH.inverter.rKPerW * rngTh.uniform(0.95, 1.05);
  const pumpScale = rngTh.uniform(0.96, 1.04);
  const tPe = tAmb + TH.peCoolantRiseK;
  let motorT = tPe + rngTh.uniform(-0.5, 1.5);
  let invT = tPe + rngTh.uniform(-0.5, 1.0);
  let duty = pumpDutyCommand(tAmb, 0, true);
  let flow = pumpCurve(duty) * pumpScale;
  let tin = coolantEquilibrium(tAmb, flow) + rngTh.uniform(-0.3, 0.3);
  let pAvgKw = 0;

  const rngIso = rngStream(def.seed, 'truth:iso');
  const r25 = rngIso.uniform(3000, 4500);
  const isoPhase = rngIso.uniform(0, 2 * Math.PI);

  const rngAmb = rngStream(def.seed, 'truth:ambient');
  const ambPhase = rngAmb.uniform(0, 2 * Math.PI);
  let soak = soakEquilibrium(0); // parked before the run: heat-soaked bumper

  const rngLv = rngStream(def.seed, 'truth:lv');
  const vSet = rngLv.uniform(13.9, 14.3);
  const vRest = rngLv.uniform(12.55, 12.85);
  let lv = vSet;

  const rngCam = rngStream(def.seed, 'truth:camera');
  const cam0 = rngCam.int(0, 5000);
  const camRate = 30 * (1 + rngCam.gauss(0, 30e-6));
  let camT = 0;

  const rngRadar = rngStream(def.seed, 'truth:radar');
  const geo = def.track.geometry;
  const segs = obstacleSegments(geo.obstacles ?? []);
  const objs = radarObjects(geo.landmarks ?? [], geo.obstacles ?? []);
  const tracker = new RadarTracker(objs.length);
  const detect = () => rngRadar.next() < 0.97;
  let radar = 0;
  let clutter = 0;

  const pose: Pose2 = { x: 0, z: 0, yaw: 0 };
  const cells = { min: 0, max: 0 };

  return {
    record(h: TruthHistory, k: number, t: number, s: number, v: number, ride: RideModel, pack: PackModel, packI: number, ign: boolean, tqReq: number, pBrake: number) {
      for (let i = 0; i < 4; i++) h.travel[i]![k] = ride.travel(i);
      h.pedalAcc[k] = Math.min(100, (100 * tqReq) / VEHICLE.motorTorqueNm);
      h.brakeSwitch[k] = pBrake > 1.0 ? 1 : 0; // the switch closes with pedal travel (≈ 1 bar in the line)
      h.motorT[k] = motorT;
      h.invT[k] = invT;
      h.pumpDuty[k] = duty;
      h.coolFlow[k] = flow;
      h.coolTin[k] = tin;
      pack.cellExtremes(packI, cells);
      h.cellMin[k] = cells.min;
      h.cellMax[k] = cells.max;
      h.isoKohm[k] = r25 * Math.exp(-0.03 * (pack.meanTemp() - 25)) * (1 + 0.02 * Math.sin((2 * Math.PI * t) / 150 + isoPhase));
      def.track.poseAt(s, pose);
      for (let j = 0; j < USS_MOUNTS.length; j++) h.uss[j]![k] = ussRange(USS_MOUNTS[j]!, pose, segs);
      // radar: a 20 Hz cycle; objects in view are detected with Pd 0.97 and tracked M-of-N, plus a rare clutter
      // track (three cycles)
      if (k % 5 === 0) {
        if (ign) {
          radar = tracker.cycle(pose, objs, detect);
          if (clutter > 0) clutter--;
          else if (rngRadar.next() < 0.0001) clutter = 3; // a ghost target ≈ every 8 min of driving
          radar += clutter > 0 ? 1 : 0;
        } else {
          tracker.reset();
          radar = 0;
          clutter = 0;
        }
      }
      h.radarCount[k] = radar;
      h.camCount[k] = cam0 + Math.floor(camRate * camT);
      h.ambT[k] = tAmb + 0.3 * Math.sin((2 * Math.PI * t) / 120 + ambPhase) + soak;
      h.lvV[k] = lv;
      void v;
    },
    advance(dt: number, v: number, torque: number, omegaM: number, pElec: number, pAux: number, pack: PackModel, ign: boolean, bits: number) {
      motorT = nodeStep(motorT, motorLossW(torque, omegaM), tPe, motCap, motR, dt);
      invT = nodeStep(invT, inverterLossW(pElec, ign), tPe, invCap, invR, dt);
      pAvgKw += (((pElec + pAux) / 1000 - pAvgKw) * dt) / TH.controller.avgTauS;
      let tMax = Number.NEGATIVE_INFINITY;
      for (let m = 0; m < pack.temp.length; m++) tMax = Math.max(tMax, pack.temp[m]!);
      duty = slewDuty(duty, pumpDutyCommand(tMax, pAvgKw, ign), dt);
      flow += ((pumpCurve(duty) * pumpScale - flow) * dt) / TH.pump.tauS;
      tin += ((coolantEquilibrium(tAmb, flow) - tin) * dt) / TH.coolant.tauS;
      soak += ((soakEquilibrium(v) - soak) * dt) / SOAK_TAU_S;
      if (ign) camT += dt;
      // 12 V rail: the DC-DC holds its set point (a few mV per amp of load) while the HV side is up, else the
      // battery rests
      const loadA = (pAux + ((bits & LAMP.low) !== 0 ? 110 : 0) + ((bits & LAMP.brake) !== 0 ? 12 : 0)) / vSet;
      const target = ign ? vSet - 0.003 * (loadA - 60) : vRest;
      lv += ((target - lv) * dt) / (ign ? 0.5 : 3);
    },
  };
}
