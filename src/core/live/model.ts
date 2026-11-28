/**
 * Lightweight continuous model behind the live twin, with data assimilation at each sparse sample.
 *
 * Between samples (~9 s apart) the state evolves in closed form, so any instant can be evaluated
 * directly (cheap seek, deterministic replay):
 *   speed      v(x) = v_k + a_k · T_A (1 − e^(−x/T_A))     measured long. accel, fading over T_A = 3 s,
 *                                                          never crossing zero by prediction alone;
 *   distance   s(x) = ∫ v                                   (wheel spin = per-wheel share of s / r);
 *   steering, body pitch / roll, wheel lift: first-order approach to the latest measured target.
 * At each sample the predicted speed is compared with the measurement (the innovation = residual) and
 * corrected with a scalar Kalman gain: P grows by q·Δt between samples, K = P / (P + R).
 */
import { lateralFromSteering, STEERING_RATIO } from './diagnostics';
import type { LiveSample, Quad4 } from './sample';

type Quad = [number, number, number, number];

export const T_ACCEL_S = 3; // how long a measured longitudinal acceleration keeps acting in prediction
export const T_STEER_S = 0.5;
export const T_BODY_S = 0.35;
export const T_LIFT_S = 0.25;
/** Speed process noise, (m/s)² per s, and measurement noise, (m/s)² (≈ 0.5 km/h σ). */
export const SPEED_Q = 0.5;
export const SPEED_R = (0.5 / 3.6) ** 2;
/** Dead reckoning stops this long after the last sample (the link check reports STALE before that). */
export const MAX_EXTRAPOLATION_S = 30;
/**
 * Body attitude gains. Roll: atan(0.023 m/(m/s²) / 1.54 m track) = 0.0149 rad per m/s² (8.4°/g, the
 * fleet's own suspension-travel roll gradient). Pitch: 0.008 rad per m/s² (4.6°/g, a typical SUV with
 * anti-dive geometry); + = nose down under braking. Both clamped to ±0.08 rad.
 */
export const ROLL_RAD_PER_MPS2 = Math.atan(0.023 / 1.54);
export const PITCH_RAD_PER_MPS2 = 0.008;
export const ATTITUDE_LIMIT_RAD = 0.08;
/** Wheel lift = 0.6 × suspension travel, clamped to ±7 cm so the wheel stays inside its arch. */
export const LIFT_GAIN = 0.6;
export const LIFT_LIMIT_M = 0.07;
export const WHEEL_RADIUS_M = 0.34;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const decay = (x: number, tau: number) => Math.exp(-Math.max(0, x) / tau);
const lag = (from: number, to: number, x: number, tau: number) => to + (from - to) * decay(x, tau);

export interface Knot {
  /** Model time of the sample, s. */
  tau: number;
  sample: LiveSample;
  /** State right after assimilating the sample. */
  s: number;
  v: number;
  a: number;
  /** Speed error variance after the update, (m/s)². */
  p: number;
  sw0: number;
  swTarget: number;
  pitch0: number;
  pitchTarget: number;
  roll0: number;
  rollTarget: number;
  lift0: Quad;
  liftTarget: Quad;
  spin0: Quad;
  /** Wheel speed / vehicle speed per corner (from the sample; 1 when unknown). */
  ratio: Quad;
  /** Prediction at the sample time and the innovation (measured − predicted), km/h; null on the first knot. */
  predictedKmh: number | null;
  residualKmh: number | null;
  gain: number;
}

export interface ModelState {
  tau: number;
  s: number;
  /** m/s, signed. */
  v: number;
  /** m/s², the acceleration the model is applying. */
  a: number;
  steeringDeg: number;
  pitch: number;
  roll: number;
  lift: Quad;
  spin: Quad;
  /** Measured-only values (held from the active sample). */
  knot: Knot;
  /** Seconds since the active sample. */
  sinceSample: number;
  /** True once dead reckoning has stopped (no sample for MAX_EXTRAPOLATION_S). */
  frozen: boolean;
}

const num = (v: number | null | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function attitudeTargets(s: LiveSample): { pitch: number; roll: number } {
  return {
    pitch: clamp(-num(s.accelLong, 0) * PITCH_RAD_PER_MPS2, -ATTITUDE_LIMIT_RAD, ATTITUDE_LIMIT_RAD),
    roll: clamp(num(s.accelLat, 0) * ROLL_RAD_PER_MPS2, -ATTITUDE_LIMIT_RAD, ATTITUDE_LIMIT_RAD),
  };
}

export function liftTargets(travel: Quad4, fallback: Quad): Quad {
  return travel.map((t, i) => (t === null ? fallback[i]! : clamp(t * LIFT_GAIN, -LIFT_LIMIT_M, LIFT_LIMIT_M))) as Quad;
}

function ratios(s: LiveSample, fallback: Quad): Quad {
  const v = s.speedKmh;
  return s.wheelKmh.map((w, i) => (w !== null && v !== null && Math.abs(v) > 1 ? clamp(w / v, 0.5, 1.5) : fallback[i]!)) as Quad;
}

/** Speed and distance x seconds after a knot (closed form; prediction never reverses direction). */
function kinematics(k: Knot, x: number): { v: number; s: number; a: number } {
  const T = T_ACCEL_S;
  const xc = Math.max(0, x);
  const vAt = (t: number) => k.v + k.a * T * (1 - Math.exp(-t / T));
  const sAt = (t: number) => k.s + k.v * t + k.a * T * (t - T * (1 - Math.exp(-t / T)));
  // would the predicted speed cross zero? (only when accelerating against the motion)
  if (k.v !== 0 && Math.sign(k.a) === -Math.sign(k.v)) {
    const r = -k.v / (k.a * T);
    if (r < 1) {
      const x0 = -T * Math.log(1 - r);
      if (xc >= x0) return { v: 0, s: sAt(x0), a: 0 };
    }
  }
  return { v: vAt(xc), s: sAt(xc), a: k.a * Math.exp(-xc / T) };
}

/**
 * First knot from a sample. `carry` continues distance and wheel spin from an earlier model run (used
 * when the oldest samples are trimmed from the buffer, so the car does not jump back to s = 0).
 */
export function initialKnot(sample: LiveSample, tau: number, carry?: { s: number; spin0: Quad }): Knot {
  const v = num(sample.speedKmh, 0) / 3.6;
  const sw = num(sample.steeringDeg, 0);
  const att = attitudeTargets(sample);
  const lift = liftTargets(sample.travelM, [0, 0, 0, 0]);
  return {
    tau,
    sample,
    s: carry?.s ?? 0,
    v,
    a: num(sample.accelLong, 0),
    p: SPEED_R,
    sw0: sw,
    swTarget: sw,
    pitch0: att.pitch,
    pitchTarget: att.pitch,
    roll0: att.roll,
    rollTarget: att.roll,
    lift0: lift,
    liftTarget: lift,
    spin0: carry ? [...carry.spin0] : [0, 0, 0, 0],
    ratio: ratios(sample, [1, 1, 1, 1]),
    predictedKmh: null,
    residualKmh: null,
    gain: 1,
  };
}

/** Evaluate the model at time tau from the knot that precedes it. */
export function evaluate(k: Knot, tau: number): ModelState {
  const raw = tau - k.tau;
  const frozen = raw > MAX_EXTRAPOLATION_S;
  const x = clamp(raw, 0, MAX_EXTRAPOLATION_S);
  const kin = kinematics(k, x);
  const ds = kin.s - k.s;
  const spin = k.spin0.map((sp, i) => sp + (ds * k.ratio[i]!) / WHEEL_RADIUS_M) as Quad;
  return {
    tau,
    s: kin.s,
    v: kin.v,
    a: kin.a,
    steeringDeg: lag(k.sw0, k.swTarget, x, T_STEER_S),
    pitch: lag(k.pitch0, k.pitchTarget, x, T_BODY_S),
    roll: lag(k.roll0, k.rollTarget, x, T_BODY_S),
    lift: k.lift0.map((l, i) => lag(l, k.liftTarget[i]!, x, T_LIFT_S)) as Quad,
    spin,
    knot: k,
    sinceSample: Math.max(0, raw),
    frozen,
  };
}

/** Assimilate the next sample: predict to its time, measure the innovation, correct, start a new knot. */
export function assimilate(prev: Knot, sample: LiveSample, tau: number): Knot {
  const st = evaluate(prev, tau);
  const dt = Math.max(0, tau - prev.tau);
  const pPred = prev.p + SPEED_Q * Math.min(dt, MAX_EXTRAPOLATION_S);
  const measured = sample.speedKmh;
  let v = st.v;
  let p = pPred;
  let gain = 0;
  let residualKmh: number | null = null;
  if (measured !== null && Number.isFinite(measured)) {
    gain = pPred / (pPred + SPEED_R);
    const innov = measured / 3.6 - st.v;
    v = st.v + gain * innov;
    p = (1 - gain) * pPred;
    residualKmh = innov * 3.6;
  }
  // acceleration for the next prediction: the measured one, else the finite-difference trend
  const a = sample.accelLong !== null && Number.isFinite(sample.accelLong) ? sample.accelLong : dt > 0 && measured !== null ? clamp((v - prev.v) / dt, -3, 3) : 0;
  const att = attitudeTargets(sample);
  return {
    tau,
    sample,
    s: st.s,
    v,
    a,
    p,
    sw0: st.steeringDeg,
    swTarget: num(sample.steeringDeg, prev.swTarget),
    pitch0: st.pitch,
    pitchTarget: att.pitch,
    roll0: st.roll,
    rollTarget: att.roll,
    lift0: st.lift,
    liftTarget: liftTargets(sample.travelM, prev.liftTarget),
    spin0: st.spin,
    ratio: ratios(sample, prev.ratio),
    predictedKmh: st.v * 3.6,
    residualKmh,
    gain,
  };
}

/** Index of the last knot with tau ≤ t (0 when t precedes every knot). */
export function knotIndexAt(knots: readonly Knot[], t: number): number {
  let lo = 0;
  let hi = knots.length - 1;
  if (hi < 0) return -1;
  if (t >= knots[hi]!.tau) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (knots[mid]!.tau <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Yaw rate implied by speed and steering (kinematic bicycle), deg/s; + = turning left. */
export function yawRateDps(vMps: number, steeringDeg: number): number {
  if (Math.abs(vMps) < 0.1) return 0;
  return ((lateralFromSteering(vMps * 3.6, steeringDeg) / vMps) * 180) / Math.PI;
}

/** Road-wheel angle from the steering-wheel angle, rad. */
export const roadWheelRad = (steeringDeg: number) => ((steeringDeg / STEERING_RATIO) * Math.PI) / 180;
