/** Deterministic helpers for the simulations. Pure. */
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const clamp01 = (v: number): number => clamp(v, 0, 1);
export const ramp = (t: number, t0: number, t1: number): number => clamp01((t - t0) / (t1 - t0));
export const smooth = (t: number, t0: number, t1: number): number => {
  const x = ramp(t, t0, t1);
  return x * x * (3 - 2 * x);
};
export const wrap01 = (x: number): number => x - Math.floor(x);

/** piecewise-linear through [t, v] knots (sorted by t), clamped at both ends */
export function knots(table: readonly (readonly [number, number])[], t: number): number {
  const n = table.length;
  const first = table[0]!;
  if (t <= first[0]) return first[1];
  const last = table[n - 1]!;
  if (t >= last[0]) return last[1];
  for (let i = 1; i < n; i++) {
    const b = table[i]!;
    if (t <= b[0]) {
      const a = table[i - 1]!;
      const span = b[0] - a[0];
      return span <= 0 ? b[1] : a[1] + ((b[1] - a[1]) * (t - a[0])) / span;
    }
  }
  return last[1];
}

/** deterministic pseudo-random number in [0, 1) */
export function hash01(i: number, k: number): number {
  let h = (Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul((k | 0) + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export interface Integral {
  readonly dt: number;
  readonly v: Float64Array;
}

/** cumulative trapezoid integral of fn over [0, durationS], computed once at model creation */
export function integrate(fn: (t: number) => number, durationS: number, dt = 0.01): Integral {
  const n = Math.ceil(durationS / dt) + 1;
  const v = new Float64Array(n + 1);
  let prev = fn(0);
  for (let i = 1; i <= n; i++) {
    const cur = fn(Math.min(i * dt, durationS + dt));
    v[i] = v[i - 1]! + 0.5 * (prev + cur) * dt;
    prev = cur;
  }
  return { dt, v };
}

/** linear interpolation into the table; clamped */
export function integralAt(I: Integral, t: number): number {
  const x = Math.max(0, t) / I.dt;
  const last = I.v.length - 1;
  if (x >= last) return I.v[last]!;
  const i = Math.floor(x);
  const f = x - i;
  return I.v[i]! + (I.v[i + 1]! - I.v[i]!) * f;
}
