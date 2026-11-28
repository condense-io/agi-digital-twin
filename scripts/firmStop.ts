/**
 * A firm stop (≈ 0.6 g) for the landing's motion clip, driven through the simulation's own 7-DOF ride model
 * (src/core/ride.ts — the same model, springs, dampers and pitch arm the truth run uses).
 *
 * Why not a scenario run: the sim's driver (src/core/vehicle.ts) plans comfort stops (≤ 1 m/s², PI floor
 * −2.5 m/s², 3 m/s³), so no scenario can brake this hard; its 9 km/h parking stop dives 0.15° — invisible.
 * Here the longitudinal motion is scripted instead — pull away from the clip's previous speed, cruise, a
 * firm stop (25 m/s³ pedal, `decel` m/s²), hold — and everything the body does is the ride model's answer.
 *
 * Pure and deterministic: used by scripts/bake-landing.ts and checked by test/firmStop.test.ts.
 */
import { RideModel } from '../src/core/ride';
import { VEHICLE } from '../src/core/vehicleSpec';

export interface FirmStopPlan {
  /** Speed (m/s) and longitudinal acceleration (m/s²) at t = 0: the segment picks up from what precedes it. */
  v0: number;
  a0: number;
  /** Pull away to this speed (m/s) at up to `accel` (m/s²), then hold it for `cruiseS` (s). */
  vCruise: number;
  accel: number;
  cruiseS: number;
  /** The stop: deceleration (m/s², positive) and how fast the pedal goes down (m/s³). */
  decel: number;
  jerkBrake: number;
  /** Seconds stood still on the brake after the car stops. */
  holdS: number;
}

/** The landing's stop: a brisk pull-away to 30 km/h, a moment's cruise, ≈ 0.6 g to a stop, then hold. */
export const FIRM_STOP: Omit<FirmStopPlan, 'v0' | 'a0'> = {
  vCruise: 30 / 3.6,
  accel: 2.5,
  cruiseS: 0.4,
  decel: 6,
  jerkBrake: 25,
  holdS: 1.3,
};

export interface FirmStopTrace {
  hz: number;
  n: number;
  t: Float64Array;
  /** Distance (m), speed (m/s), longitudinal acceleration (m/s², − = braking). */
  s: Float64Array;
  v: Float64Array;
  ax: Float64Array;
  /** Ride model output: heave at mid-wheelbase (m, + up), pitch (rad, + nose down), wheel-centre lifts (m). */
  heave: Float64Array;
  pitch: Float64Array;
  lift: Float64Array[];
  /** Cumulative wheel spin (rad), FL FR RL RR. */
  spin: Float64Array[];
  /** Brake pedal pressed (lamps on). */
  brake: Uint8Array;
  /** Frames: first one with the pedal down, first one stood still. */
  iBrake: number;
  iStop: number;
}

const PHYS_HZ = 1200; // 40 sub-steps per 30 Hz frame (the truth run uses 1 kHz; any rate ≫ the 12 Hz wheel hop works)
const MOTOR_TAU = 0.05;
const BRAKE_TAU = 0.08;
const JERK_DRIVE = 3; // m/s³, as the sim's driver
const ZERO_ROAD = [0, 0, 0, 0] as const;

/** Integrate the plan and sample it at `hz`. */
export function firmStop(plan: FirmStopPlan, hz = 30): FirmStopTrace {
  const dt = 1 / PHYS_HZ;
  const sub = Math.round(PHYS_HZ / hz);
  const ride = new RideModel();
  // pre-roll at the entry acceleration so the body starts in its steady squat / dive, not at rest
  for (let k = 0; k < 2 * PHYS_HZ; k++) ride.step(dt, ZERO_ROAD, plan.a0, 0);

  const rows: { t: number; s: number; v: number; ax: number; heave: number; pitch: number; lift: number[]; spin: number[]; brake: boolean }[] = [];
  let v = plan.v0;
  let ax = plan.a0;
  let cmd = plan.a0;
  let s = 0;
  const spin = [0, 0, 0, 0];
  type Phase = 'pull' | 'cruise' | 'brake' | 'hold';
  let phase: Phase = v < plan.vCruise - 0.05 ? 'pull' : 'cruise';
  let cruiseT = 0;
  let holdT = 0;
  let iBrake = -1;
  let iStop = -1;
  for (let k = 0; ; k++) {
    if (k % sub === 0) {
      const i = rows.length;
      if (phase === 'brake' && iBrake < 0) iBrake = i;
      if (phase === 'hold' && iStop < 0) iStop = i;
      rows.push({
        t: i / hz,
        s,
        v,
        ax,
        heave: ride.heaveAtOrigin(),
        pitch: ride.th,
        lift: Array.from(ride.zu),
        spin: [...spin],
        brake: phase === 'brake' || phase === 'hold',
      });
      if (phase === 'hold' && holdT >= plan.holdS) break;
    }
    // ---- driver: a jerk-limited command ----
    let want = 0;
    if (phase === 'pull') {
      // ease off so the cruise speed is met without overshoot (a(v) tapers over the last 0.8 m/s)
      want = plan.accel * Math.min(1, Math.max(0, (plan.vCruise - v) / 0.8));
      if (v >= plan.vCruise - 0.1) {
        phase = 'cruise';
        cruiseT = 0;
      }
    } else if (phase === 'cruise') {
      want = 0;
      cruiseT += dt;
      if (cruiseT >= plan.cruiseS) phase = 'brake';
    } else if (phase === 'brake') want = -plan.decel;
    const up = phase === 'brake' ? plan.jerkBrake : JERK_DRIVE;
    cmd += Math.min(Math.max(want - cmd, -up * dt), JERK_DRIVE * dt);
    // ---- actuators (first-order lag) and the car ----
    if (phase === 'hold') {
      ax = 0;
      v = 0;
      holdT += dt;
    } else {
      ax += ((cmd - ax) * dt) / (cmd < 0 ? BRAKE_TAU : MOTOR_TAU);
      const vNew = v + ax * dt;
      if (phase === 'brake' && vNew <= 0) {
        // the brakes hold the car: the deceleration ends at once (the body rebounds on its springs)
        ax = (0 - v) / dt;
        v = 0;
        phase = 'hold';
        holdT = 0;
      } else v = vNew;
    }
    s += v * dt;
    ride.step(dt, ZERO_ROAD, ax, 0);
    for (let w = 0; w < 4; w++) spin[w] = spin[w]! + (v / VEHICLE.wheelRadius) * dt;
    if (k > 120 * PHYS_HZ) throw new Error('firmStop: plan never reaches a stop');
  }

  const n = rows.length;
  const f64 = () => new Float64Array(n);
  const out: FirmStopTrace = {
    hz,
    n,
    t: f64(),
    s: f64(),
    v: f64(),
    ax: f64(),
    heave: f64(),
    pitch: f64(),
    lift: [f64(), f64(), f64(), f64()],
    spin: [f64(), f64(), f64(), f64()],
    brake: new Uint8Array(n),
    iBrake,
    iStop,
  };
  rows.forEach((r, i) => {
    out.t[i] = r.t;
    out.s[i] = r.s;
    out.v[i] = r.v;
    out.ax[i] = r.ax;
    out.heave[i] = r.heave;
    out.pitch[i] = r.pitch;
    out.brake[i] = r.brake ? 1 : 0;
    for (let w = 0; w < 4; w++) {
      out.lift[w]![i] = r.lift[w]!;
      out.spin[w]![i] = r.spin[w]!;
    }
  });
  return out;
}
