import type { TrackGeometry } from '@/core/contracts';

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const wrapPi = (a: number) => {
  let d = a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

/**
 * Samples any conforming TrackGeometry at an arc length (closed loops wrap; yaw is unwrapped so
 * interpolation never spins through ±π). World space, metres. Left normal = (cos yaw, −sin yaw).
 */
export class TrackSampler {
  readonly n: number;
  readonly step: number;
  readonly length: number;
  readonly closed: boolean;
  readonly halfWidth: number;
  private readonly yawU: Float64Array;
  private readonly turn: number;

  constructor(readonly geo: TrackGeometry) {
    this.n = Math.floor(geo.points.length / 3);
    this.step = geo.step;
    this.closed = geo.closed;
    this.halfWidth = geo.halfWidth;
    this.length = geo.length > 0 ? geo.length : (this.n - 1) * geo.step;
    const yawU = new Float64Array(this.n);
    for (let k = 0; k < this.n; k++) {
      const y = geo.yaw[k] ?? 0;
      yawU[k] = k === 0 ? y : yawU[k - 1]! + wrapPi(y - yawU[k - 1]!);
    }
    this.yawU = yawU;
    this.turn = this.closed && this.n > 1 ? yawU[this.n - 1]! + wrapPi((geo.yaw[0] ?? 0) - yawU[this.n - 1]!) - yawU[0]! : 0;
  }

  /** Wrap s into the track's domain (closed loops) or clamp it (open tracks). */
  norm(s: number): number {
    if (this.closed) return ((s % this.length) + this.length) % this.length;
    return Math.min(Math.max(s, 0), (this.n - 1) * this.step);
  }

  /** Signed along-track distance from a to b (closed loops take the short way round). */
  delta(a: number, b: number): number {
    const d = b - a;
    if (!this.closed) return d;
    const L = this.length;
    return ((((d + L / 2) % L) + L) % L) - L / 2;
  }

  sample(s: number, out: TrackSample): TrackSample {
    const n = this.n;
    const p = this.geo.points;
    if (n < 2) {
      out.x = p[0] ?? 0;
      out.y = p[1] ?? 0;
      out.z = p[2] ?? 0;
      out.yaw = this.geo.yaw[0] ?? 0;
      return out;
    }
    let lap = 0;
    let ss = s;
    if (this.closed) {
      lap = Math.floor(s / this.length);
      ss = s - lap * this.length;
    } else ss = Math.min(Math.max(s, 0), (n - 1) * this.step);
    const fi = ss / this.step;
    let i0 = Math.floor(fi);
    if (i0 > n - 1) i0 = n - 1;
    if (i0 < 0) i0 = 0;
    let i1 = i0 + 1;
    let yawAdd = 0;
    if (i1 >= n) {
      if (this.closed) {
        i1 = 0;
        yawAdd = this.turn;
      } else i1 = n - 1;
    }
    const f = Math.min(1, Math.max(0, fi - i0));
    out.x = p[i0 * 3]! + (p[i1 * 3]! - p[i0 * 3]!) * f;
    out.y = p[i0 * 3 + 1]! + (p[i1 * 3 + 1]! - p[i0 * 3 + 1]!) * f;
    out.z = p[i0 * 3 + 2]! + (p[i1 * 3 + 2]! - p[i0 * 3 + 2]!) * f;
    const y0 = this.yawU[i0]!;
    const y1 = this.yawU[i1]! + yawAdd;
    out.yaw = y0 + (y1 - y0) * f + lap * this.turn;
    return out;
  }
}
