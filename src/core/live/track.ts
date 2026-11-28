/**
 * The live twin's lane: a closed "stadium" loop (two long straights joined by left-hand semicircles),
 * so distance integrated from live speed can run forever without a teleport. Contract frame: yaw 0 faces
 * +Z, forward = (sin ψ, cos ψ), positive yaw = turning left, left normal = (cos ψ, −sin ψ).
 */
import type { TrackGeometry } from '../contracts';

export interface LoopOptions {
  straightM?: number;
  radiusM?: number;
  stepM?: number;
  halfWidthM?: number;
}

export function buildLiveLoop(opts: LoopOptions = {}): TrackGeometry {
  const L = opts.straightM ?? 600;
  const R = opts.radiusM ?? 90;
  const step = opts.stepM ?? 1;
  const arc = Math.PI * R;
  const length = 2 * L + 2 * arc;
  const n = Math.round(length / step) + 1;
  const ds = length / (n - 1);
  const points = new Float32Array(3 * n);
  const yaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = poseOnLoop(i * ds, L, R);
    points[3 * i] = p.x;
    points[3 * i + 1] = 0;
    points[3 * i + 2] = p.z;
    yaw[i] = p.yaw;
  }
  return { points, yaw, step: ds, length, halfWidth: opts.halfWidthM ?? 3.5, closed: true, features: [] };
}

/** Exact pose at arc length s ∈ [0, length] (yaw unwrapped: 0 → 2π over one lap). */
function poseOnLoop(s: number, L: number, R: number): { x: number; z: number; yaw: number } {
  const arc = Math.PI * R;
  if (s <= L) return { x: 0, z: s, yaw: 0 };
  if (s <= L + arc) {
    const th = (s - L) / R; // left turn about the centre (R, L)
    return { x: R - R * Math.cos(th), z: L + R * Math.sin(th), yaw: th };
  }
  if (s <= 2 * L + arc) return { x: 2 * R, z: L - (s - L - arc), yaw: Math.PI };
  const th = (s - 2 * L - arc) / R; // second left turn about (R, 0)
  return { x: R + R * Math.cos(th), z: -R * Math.sin(th), yaw: Math.PI + th };
}

/**
 * Pose at any distance (laps wrap; yaw keeps unwrapping by one full turn per lap so the camera never
 * spins through ±π when the lap counter rolls over).
 */
export function sampleLoop(g: TrackGeometry, s: number): { x: number; z: number; yaw: number } {
  const n = g.yaw.length;
  const lap = Math.floor(s / g.length);
  const u = s - lap * g.length;
  const fi = Math.min(Math.max(u / g.step, 0), n - 1);
  const i = Math.min(Math.floor(fi), n - 2);
  const f = fi - i;
  const p = g.points;
  const x = p[3 * i]! + (p[3 * i + 3]! - p[3 * i]!) * f;
  const z = p[3 * i + 2]! + (p[3 * i + 5]! - p[3 * i + 2]!) * f;
  const yaw = g.yaw[i]! + (g.yaw[i + 1]! - g.yaw[i]!) * f + lap * 2 * Math.PI;
  return { x, z, yaw };
}
