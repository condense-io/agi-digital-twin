/** Pure chart geometry for the guard small multiples (tested in test/ota.chart.test.ts). */

/** Linear scale from a data domain to a pixel range; a zero-width domain maps to r0. */
export function linear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  if (d1 === d0) return () => r0;
  const k = (r1 - r0) / (d1 - d0);
  return (v) => r0 + (v - d0) * k;
}

/** The smallest m·10^k ≥ v with m in {1, 2, 2.5, 5, 10}; v ≤ 0 gives 1. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) {
    const c = m * p;
    if (c >= v * (1 - 1e-12)) return Number(c.toPrecision(6));
  }
  return Number((10 * p).toPrecision(6));
}

const half = (v: number): number => Math.round(v * 2) / 2;

/** One path: 'M' starts each run (at the start or after a null), 'L' continues; coordinates rounded to 0.5 px. */
export function segmentsPath(points: readonly (readonly [number, number] | null)[], x: (v: number) => number, y: (v: number) => number): string {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${half(x(p[0]))} ${half(y(p[1]))}`;
    pen = true;
  }
  return d;
}

/** Closest index in [0, maxIndex] to time t (ties go to the lower index). */
export function nearestIndex(times: ArrayLike<number>, t: number, maxIndex: number): number {
  if (maxIndex < 0) return 0;
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i <= maxIndex; i++) {
    const d = Math.abs(times[i]! - t);
    if (d < bd - 1e-12) {
      bd = d;
      best = i;
    }
  }
  return best;
}
