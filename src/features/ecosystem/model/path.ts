/** Polyline helpers on the fleet map's km plane (x to the east, y to the south). Pure functions. */
export type Pt = readonly [number, number];

export function polyLength(pts: readonly Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return len;
}

/** The point `s` km along the polyline (clamped to its ends). */
export function pointAlong(pts: readonly Pt[], s: number): [number, number] {
  if (pts.length === 0) return [0, 0];
  if (s <= 0) return [pts[0]![0], pts[0]![1]];
  let left = s;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= seg && seg > 0) {
      const u = left / seg;
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    }
    left -= seg;
  }
  const last = pts[pts.length - 1]!;
  return [last[0], last[1]];
}

/** y of an x-monotone polyline at x (clamped to its ends). */
export function yAt(pts: readonly Pt[], x: number): number {
  if (pts.length === 0) return 0;
  if (x <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (x <= b[0]) return b[0] > a[0] ? a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]) : b[1];
  }
  return pts[pts.length - 1]![1];
}

/** Round to 0.01 (km) for compact, stable timelines. */
export const r2 = (v: number): number => Math.round(v * 100) / 100;
/** Round to 0.001 (state of charge 0–1, i.e. 0.1 %). */
export const r3 = (v: number): number => Math.round(v * 1000) / 1000;
