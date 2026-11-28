import type { TwinFrame } from '@/core/contracts';

/**
 * Rolling per-sensor history for the inspector charts. Filled from the render loop at ≤ 30 Hz (refs, not
 * React state); read by the charts at 10 Hz. A backward seek clears it; a forward jump inserts a gap.
 */
const CAP = 1024;

export interface Ring {
  t: Float64Array;
  m: Float64Array; // NaN = gap / null
  w: Float64Array;
  r: Float64Array;
  head: number;
  size: number;
}

const newRing = (): Ring => ({
  t: new Float64Array(CAP),
  m: new Float64Array(CAP),
  w: new Float64Array(CAP),
  r: new Float64Array(CAP),
  head: 0,
  size: 0,
});

export class SeriesStore {
  private rings = new Map<string, Ring>();
  private lastT = -Infinity;
  private lastPushWall = 0;
  version = 0;

  /** Called once per rendered frame; samples at ≤ 30 Hz of wall time. */
  sample(frame: TwinFrame, wallNow: number) {
    const t = frame.t;
    if (t < this.lastT - 1e-6) this.clear();
    if (t === this.lastT) return;
    if (wallNow - this.lastPushWall < 1 / 30 && t - this.lastT < 0.5) return;
    const gap = Number.isFinite(this.lastT) && t - this.lastT > 1.0;
    this.lastPushWall = wallNow;
    for (const s of frame.sensors) {
      let ring = this.rings.get(s.id);
      if (!ring) {
        ring = newRing();
        this.rings.set(s.id, ring);
      }
      if (gap) this.push(ring, (this.lastT + t) / 2, NaN, NaN, NaN);
      this.push(ring, t, s.measured ?? NaN, s.twin ?? NaN, s.residual ?? NaN);
    }
    this.lastT = t;
    this.version++;
  }

  private push(ring: Ring, t: number, m: number, w: number, r: number) {
    const i = ring.head;
    ring.t[i] = t;
    ring.m[i] = m;
    ring.w[i] = w;
    ring.r[i] = r;
    ring.head = (i + 1) % CAP;
    ring.size = Math.min(CAP, ring.size + 1);
  }

  clear() {
    this.rings.clear();
    this.lastT = -Infinity;
    this.version++;
  }

  /** Ordered copies of the last `windowS` seconds, gaps as null (uPlot breaks lines on null). */
  window(id: string, tEnd: number, windowS: number): [number[], (number | null)[], (number | null)[], (number | null)[]] {
    const ring = this.rings.get(id);
    const ts: number[] = [];
    const ms: (number | null)[] = [];
    const ws: (number | null)[] = [];
    const rs: (number | null)[] = [];
    if (!ring) return [ts, ms, ws, rs];
    const start = (ring.head - ring.size + CAP) % CAP;
    for (let k = 0; k < ring.size; k++) {
      const i = (start + k) % CAP;
      const t = ring.t[i]!;
      if (t < tEnd - windowS - 0.5 || t > tEnd + 1e-6) continue;
      ts.push(t);
      const m = ring.m[i]!;
      const w = ring.w[i]!;
      const r = ring.r[i]!;
      ms.push(Number.isNaN(m) ? null : m);
      ws.push(Number.isNaN(w) ? null : w);
      rs.push(Number.isNaN(r) ? null : r);
    }
    return [ts, ms, ws, rs];
  }
}
