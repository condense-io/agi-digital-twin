/**
 * What the parking sensors and the front radar can see (SYNTHETIC): upright boxes (back wall, soft target)
 * and map-known roadside landmarks, in world XZ. Pure geometry shared by the truth run (what each sensor
 * measures) and the twin (what it should measure, from the map and the map-matched pose).
 *
 * Car frame as everywhere: +Z forward, +X left; a pose (x, z, yaw) puts the car-local point (cx, cz) at
 * (x + cx·cosψ + cz·sinψ, z − cx·sinψ + cz·cosψ).
 */
import type { LandmarkGeometry, ObstacleGeometry } from './contracts';
import { USS_MAX_RANGE } from './sensors';
import { VEHICLE } from './vehicleSpec';

/** Ultrasonic transducers: position on the bumper face (car frame) and beam direction. */
export interface UssMount {
  id: string;
  x: number;
  z: number;
  /** boresight along +Z (front bank) or −Z (rear bank) */
  dir: 1 | -1;
}
const HALF_LEN = VEHICLE.length / 2;
/** Lateral positions, left (+X) to right: 0.36 m apart, the outer pair just inside the bumper corners. */
export const USS_X = [0.56, 0.2, -0.2, -0.56] as const;
/** Mounting height of the transducers, m. */
export const USS_Y = 0.5;
export const USS_MOUNTS: readonly UssMount[] = [
  ...USS_X.map((x, i) => ({ id: `uss.r${i + 1}`, x, z: -HALF_LEN, dir: -1 as const })),
  ...USS_X.map((x, i) => ({ id: `uss.f${i + 1}`, x, z: HALF_LEN, dir: 1 as const })),
];
/** Beam half-angle (rad) and the blind zone: closer echoes read as the minimum range. */
export const USS_HALF_ANGLE = (30 * Math.PI) / 180;
export const USS_MIN_RANGE = 0.15;

/** Front radar: mount (car frame), field of view and range for the static-target count. */
export const RADAR = { z: HALF_LEN, halfFov: (30 * Math.PI) / 180, rMin: 0.5, rMax: 60 } as const;

export interface Pose2 {
  x: number;
  z: number;
  yaw: number;
}

/** The four edges of each obstacle box as world segments [ax, az, bx, bz]. */
export function obstacleSegments(obstacles: readonly ObstacleGeometry[]): Float64Array {
  const out = new Float64Array(obstacles.length * 16);
  obstacles.forEach((o, i) => {
    const c = Math.cos(o.yaw);
    const s = Math.sin(o.yaw);
    const hw = o.width / 2;
    const hd = o.depth / 2;
    // local corners (x across, z along) → world
    const corner = (lx: number, lz: number): [number, number] => [o.x + lx * c + lz * s, o.z - lx * s + lz * c];
    const p = [corner(hw, hd), corner(-hw, hd), corner(-hw, -hd), corner(hw, -hd)];
    for (let e = 0; e < 4; e++) {
      const a = p[e]!;
      const b = p[(e + 1) % 4]!;
      out.set([a[0], a[1], b[0], b[1]], i * 16 + e * 4);
    }
  });
  return out;
}

/**
 * Range (m) one ultrasonic transducer measures: the nearest point of any segment inside its beam (a 2-D wedge
 * of ±USS_HALF_ANGLE about the boresight), clamped to [USS_MIN_RANGE, USS_MAX_RANGE]; no echo = max range.
 */
export function ussRange(m: UssMount, pose: Pose2, segs: Float64Array): number {
  if (segs.length === 0) return USS_MAX_RANGE;
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  const sx = pose.x + m.x * c + m.z * s;
  const sz = pose.z - m.x * s + m.z * c;
  // boresight (world) and the beam edges' inward normals
  const bx = m.dir * s;
  const bz = m.dir * c;
  const ca = Math.cos(USS_HALF_ANGLE);
  const sa = Math.sin(USS_HALF_ANGLE);
  // edge directions rotated ±α; inward normal = the perpendicular pointing toward the boresight
  const e1x = bx * ca - bz * sa;
  const e1z = bx * sa + bz * ca;
  const e2x = bx * ca + bz * sa;
  const e2z = -bx * sa + bz * ca;
  let n1x = -e1z;
  let n1z = e1x;
  if (n1x * bx + n1z * bz < 0) {
    n1x = -n1x;
    n1z = -n1z;
  }
  let n2x = -e2z;
  let n2z = e2x;
  if (n2x * bx + n2z * bz < 0) {
    n2x = -n2x;
    n2z = -n2z;
  }
  let best = USS_MAX_RANGE;
  for (let i = 0; i < segs.length; i += 4) {
    const ax = segs[i]! - sx;
    const az = segs[i + 1]! - sz;
    const dx = segs[i + 2]! - segs[i]!;
    const dz = segs[i + 3]! - segs[i + 1]!;
    // n·(A + u·D) ≥ 0 for both beam edges: clip u ∈ [0, 1] to the beam
    let u0 = 0;
    let u1 = 1;
    for (let e = 0; e < 2; e++) {
      const nx = e === 0 ? n1x : n2x;
      const nz = e === 0 ? n1z : n2z;
      const p = nx * ax + nz * az;
      const q = nx * dx + nz * dz;
      if (Math.abs(q) < 1e-12) {
        if (p < 0) u1 = -1;
      } else if (q > 0) u0 = Math.max(u0, -p / q);
      else u1 = Math.min(u1, -p / q);
    }
    if (u0 > u1) continue;
    const dd = dx * dx + dz * dz;
    const u = Math.min(u1, Math.max(u0, dd > 0 ? -(ax * dx + az * dz) / dd : 0));
    const px = ax + u * dx;
    const pz = az + u * dz;
    if (px * bx + pz * bz <= 0) continue; // behind the transducer
    const d = Math.hypot(px, pz);
    if (d < best) best = d;
  }
  return Math.max(USS_MIN_RANGE, Math.min(USS_MAX_RANGE, best));
}

/** Map objects the front radar can return: landmarks plus obstacle centres. */
export interface RadarObject {
  x: number;
  z: number;
}

export function radarObjects(landmarks: readonly LandmarkGeometry[], obstacles: readonly ObstacleGeometry[]): RadarObject[] {
  return [...landmarks.map((l) => ({ x: l.x, z: l.z })), ...obstacles.map((o) => ({ x: o.x, z: o.z }))];
}

/**
 * The radar's static-object track management (M-of-N): an object is confirmed once it has been detected in 2 of
 * the last 3 cycles and dropped after 3 cycles without a detection, so one missed detection never changes the
 * reported count by more than a cycle. The truth feeds it noisy detections; the twin feeds it the map's
 * expectation (everything in view is seen), so both agree on when a landmark enters and leaves the list.
 */
export class RadarTracker {
  /** last three cycles' detections per object, newest in bit 0 */
  private readonly hist: Uint8Array;
  private readonly conf: Uint8Array;
  private readonly inView: Uint8Array;
  private readonly vis: number[] = [];
  constructor(n: number) {
    this.hist = new Uint8Array(n);
    this.conf = new Uint8Array(n);
    this.inView = new Uint8Array(n);
  }

  /** One measurement cycle at the pose; `detect` decides whether an object in view is detected. Confirmed count. */
  cycle(pose: Pose2, objs: readonly RadarObject[], detect: () => boolean): number {
    const vis = this.vis;
    radarVisible(pose, objs, vis);
    for (const i of vis) this.inView[i] = 1;
    let count = 0;
    for (let i = 0; i < objs.length; i++) {
      const d = this.inView[i] && detect() ? 1 : 0;
      this.inView[i] = 0;
      if (!d && this.hist[i] === 0 && !this.conf[i]) continue; // nothing to track
      const h = ((this.hist[i]! << 1) | d) & 7;
      this.hist[i] = h;
      if ((h & 1) + ((h >> 1) & 1) + ((h >> 2) & 1) >= 2) this.conf[i] = 1;
      else if (h === 0) this.conf[i] = 0;
      count += this.conf[i]!;
    }
    return count;
  }

  reset() {
    this.hist.fill(0);
    this.conf.fill(0);
  }
}

/** Objects inside the front radar's field of view (range and azimuth), indices into `objs` written to `out`. */
export function radarVisible(pose: Pose2, objs: readonly RadarObject[], out: number[]): number {
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  const rx = pose.x + RADAR.z * s;
  const rz = pose.z + RADAR.z * c;
  const tanFov = Math.tan(RADAR.halfFov);
  out.length = 0;
  for (let i = 0; i < objs.length; i++) {
    const dx = objs[i]!.x - rx;
    const dz = objs[i]!.z - rz;
    const along = dx * s + dz * c;
    if (along < RADAR.rMin || along > RADAR.rMax) continue;
    const across = dx * c - dz * s;
    if (Math.abs(across) > along * tanFov) continue;
    if (Math.hypot(along, across) > RADAR.rMax) continue;
    out.push(i);
  }
  return out.length;
}
