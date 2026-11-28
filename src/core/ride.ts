/**
 * 7-DOF ride model: sprung-mass heave / pitch / roll + four unsprung masses, linear springs,
 * asymmetric dampers (bump / rebound), anti-roll bars and unilateral tyre contact (lift-off).
 * Coordinates are deviations from static equilibrium. Integrate with semi-implicit Euler at 1 kHz.
 *
 * Signs (contract): heave + = up; pitch + = nose DOWN; roll + = right side DOWN; wheel z + = up.
 * Corner order FL, FR, RL, RR; lx + = left, lz + = forward (relative to the CG).
 */
import { VEHICLE } from './vehicleSpec';

export const G = 9.81;

export const RIDE = {
  unsprungMass: 42, // kg per corner
  springFront: 32_000, // N/m (wheel rate)
  springRear: 30_000,
  damperBump: 1_800, // N·s/m
  damperRebound: 3_200,
  tyreStiffness: 220_000, // N/m
  tyreDamping: 150, // N·s/m
  arbFront: 18_000, // N·m/rad
  arbRear: 10_000,
  iyy: 2_100, // kg·m² (sprung)
  ixx: 520,
  /** Effective pitch arm (CG height less anti-dive / anti-squat). */
  hPitch: 0.45,
  /** CG height above the roll axis. */
  hRoll: 0.45,
} as const;

export const SPRUNG_MASS = VEHICLE.mass - 4 * RIDE.unsprungMass;
const A = VEHICLE.cgToFront;
const B = VEHICLE.cgToRear;
const HT = VEHICLE.track / 2;
/** CG → mid-wheelbase (car-local origin) longitudinal offset (origin is behind the CG). */
export const CG_AHEAD_OF_ORIGIN = VEHICLE.wheelbase / 2 - A;

export const LX: readonly number[] = [HT, -HT, HT, -HT];
export const LZ: readonly number[] = [A, A, -B, -B];

/** Quasi-static body-angle gains, used by the physical (IMU) attitude estimate. */
export const RIDE_GAINS = (() => {
  const kr = (ks: number) => (ks * RIDE.tyreStiffness) / (ks + RIDE.tyreStiffness);
  const kf = kr(RIDE.springFront);
  const kq = kr(RIDE.springRear);
  const kPitch = 2 * kf * A * A + 2 * kq * B * B;
  const kRoll = 2 * (kf + kq) * HT * HT + RIDE.arbFront + RIDE.arbRear;
  return {
    /** rad of nose-down pitch per m/s² of deceleration */
    pitchPerDecel: (SPRUNG_MASS * RIDE.hPitch) / kPitch,
    /** rad of roll (right side down) per m/s² of leftward lateral acceleration */
    rollPerLatAccel: (SPRUNG_MASS * RIDE.hRoll) / kRoll,
    heaveHz: Math.sqrt((2 * (kf + kq)) / SPRUNG_MASS) / (2 * Math.PI),
  };
})();

export class RideModel {
  z = 0;
  vz = 0;
  th = 0;
  wth = 0;
  ph = 0;
  wph = 0;
  readonly zu = new Float64Array(4);
  readonly vzu = new Float64Array(4);
  /** Last body vertical acceleration at the CG, m/s². */
  az = 0;
  /** Contact flag per corner (false = wheel in the air). */
  readonly contact = [true, true, true, true];
  private readonly fStatic = new Float64Array(4);
  private readonly prevRoad = new Float64Array(4);
  private readonly fs = new Float64Array(4);
  private primed = false;

  constructor() {
    const front = (SPRUNG_MASS * G * B) / (A + B) / 2 + RIDE.unsprungMass * G;
    const rear = (SPRUNG_MASS * G * A) / (A + B) / 2 + RIDE.unsprungMass * G;
    this.fStatic[0] = front;
    this.fStatic[1] = front;
    this.fStatic[2] = rear;
    this.fStatic[3] = rear;
  }

  /** Advance by dt with enveloped road inputs (m), longitudinal and lateral acceleration (m/s²). */
  step(dt: number, road: ArrayLike<number>, ax: number, ay: number): void {
    if (!this.primed) {
      for (let i = 0; i < 4; i++) this.prevRoad[i] = road[i] ?? 0;
      this.primed = true;
    }
    const fs = this.fs;
    for (let i = 0; i < 4; i++) {
      const zs = this.z - this.th * LZ[i]! + this.ph * LX[i]!;
      const vzs = this.vz - this.wth * LZ[i]! + this.wph * LX[i]!;
      const d = this.zu[i]! - zs; // compression +
      const dd = this.vzu[i]! - vzs;
      const ks = i < 2 ? RIDE.springFront : RIDE.springRear;
      const c = dd > 0 ? RIDE.damperBump : RIDE.damperRebound;
      fs[i] = ks * d + c * dd;
    }
    // Anti-roll bars: a force couple resisting differential compression across each axle.
    for (let axle = 0; axle < 2; axle++) {
      const l = 2 * axle;
      const r = l + 1;
      const zsl = this.z - this.th * LZ[l]! + this.ph * LX[l]!;
      const zsr = this.z - this.th * LZ[r]! + this.ph * LX[r]!;
      const diff = this.zu[l]! - zsl - (this.zu[r]! - zsr);
      const k = (axle === 0 ? RIDE.arbFront : RIDE.arbRear) / (VEHICLE.track * VEHICLE.track);
      fs[l] = fs[l]! + k * diff;
      fs[r] = fs[r]! - k * diff;
    }

    let fz = 0;
    let mth = -SPRUNG_MASS * ax * RIDE.hPitch;
    let mph = SPRUNG_MASS * ay * RIDE.hRoll;
    for (let i = 0; i < 4; i++) {
      fz += fs[i]!;
      mth -= LZ[i]! * fs[i]!;
      mph += LX[i]! * fs[i]!;
    }
    const azs = fz / SPRUNG_MASS;
    this.az = azs;
    this.vz += azs * dt;
    this.wth += (mth / RIDE.iyy) * dt;
    this.wph += (mph / RIDE.ixx) * dt;

    for (let i = 0; i < 4; i++) {
      const r = road[i] ?? 0;
      const rdot = (r - this.prevRoad[i]!) / dt;
      this.prevRoad[i] = r;
      let ft = RIDE.tyreStiffness * (r - this.zu[i]!) + RIDE.tyreDamping * (rdot - this.vzu[i]!);
      const minF = -this.fStatic[i]!;
      this.contact[i] = ft > minF;
      if (ft < minF) ft = minF; // unilateral contact: the tyre cannot pull the wheel down
      const azu = (ft - fs[i]!) / RIDE.unsprungMass;
      this.vzu[i] = this.vzu[i]! + azu * dt;
    }

    this.z += this.vz * dt;
    this.th += this.wth * dt;
    this.ph += this.wph * dt;
    for (let i = 0; i < 4; i++) this.zu[i] = this.zu[i]! + this.vzu[i]! * dt;
  }

  /** Body heave at the car-local origin (mid-wheelbase), m. */
  heaveAtOrigin(): number {
    return this.z + this.th * CG_AHEAD_OF_ORIGIN;
  }

  /**
   * Suspension travel at corner i, m: sprung corner height minus wheel-centre height (+ = extension / body up
   * relative to the wheel, − = bump), what a ride-height sensor's lever between body and lower arm reads.
   */
  travel(i: number): number {
    return this.z - this.th * LZ[i]! + this.ph * LX[i]! - this.zu[i]!;
  }
}
