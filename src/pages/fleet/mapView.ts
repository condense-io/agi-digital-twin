/**
 * Zoom, pan and marker de-overlap for the fleet map (pure; unit-tested in test/fleetUi.test.ts).
 *
 * The map is first fitted to its data (geo.ts fitView: base px); the viewer's zoom is an affine map on top:
 * screen = base × k + (x, y), with k in [1, K_MAX]. Zooming about a point keeps that point still; panning is
 * clamped so the fitted map never leaves the viewport entirely. Vehicles closer than a few pixels at the
 * current zoom merge into a cluster (convoys); a cluster that cannot be separated by zooming any further is
 * spread on a small circle instead, each member joined to its true position by a leader.
 */

export interface Zoom {
  k: number;
  x: number;
  y: number;
}

export const IDENTITY: Zoom = { k: 1, x: 0, y: 0 };
export const K_MAX = 16;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Screen position of a base-px point. */
export const apply = (z: Zoom, px: number, py: number) => ({ sx: px * z.k + z.x, sy: py * z.k + z.y });

/** Zoom by `factor` about the screen point (sx, sy), which stays where it is. */
export function zoomAt(z: Zoom, factor: number, sx: number, sy: number, kMax = K_MAX): Zoom {
  const k = clamp(z.k * factor, 1, kMax);
  const f = k / z.k;
  return { k, x: sx - (sx - z.x) * f, y: sy - (sy - z.y) * f };
}

export const panBy = (z: Zoom, dx: number, dy: number): Zoom => ({ k: z.k, x: z.x + dx, y: z.y + dy });

/**
 * Keep the zoomed map over the viewport: at k = 1 nothing moves; zoomed in, the scaled content [0, w·k] ×
 * [0, h·k] always covers the viewport (no empty band beyond the map's own edge).
 */
export function clampPan(z: Zoom, w: number, h: number): Zoom {
  if (z.k <= 1) return IDENTITY;
  return { k: z.k, x: clamp(z.x, w - w * z.k, 0), y: clamp(z.y, h - h * z.k, 0) };
}

/** Zoom that centres the screen point (sx, sy) and scales by `factor` (cluster click). */
export function zoomTo(z: Zoom, factor: number, sx: number, sy: number, w: number, h: number, kMax = K_MAX): Zoom {
  const zz = zoomAt(z, factor, sx, sy, kMax);
  return clampPan(panBy(zz, w / 2 - sx, h / 2 - sy), w, h);
}

export interface Pt {
  id: string;
  sx: number;
  sy: number;
  /** higher = drawn on top and chosen as the cluster's anchor (alarm > pending > …) */
  rank: number;
}

export interface Cluster {
  /** stable id: the members' ids joined */
  id: string;
  sx: number;
  sy: number;
  members: Pt[];
}

/**
 * Greedy clustering in screen space: points (highest rank first) join the first cluster whose centre lies within
 * `radius` px, else start one. Deterministic for a given input; singles are clusters of one. `keep` ids (the
 * selected vehicle) never merge.
 */
export function clusterPoints(points: readonly Pt[], radius: number, keep: ReadonlySet<string> = new Set()): Cluster[] {
  const order = [...points].sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id));
  const out: { sx: number; sy: number; members: Pt[] }[] = [];
  const r2 = radius * radius;
  for (const p of order) {
    if (keep.has(p.id)) {
      out.push({ sx: p.sx, sy: p.sy, members: [p] });
      continue;
    }
    const c = out.find((q) => !keep.has(q.members[0]!.id) && (q.sx - p.sx) ** 2 + (q.sy - p.sy) ** 2 <= r2);
    if (c) {
      c.members.push(p);
      // the centre follows the members' centroid (a convoy reads as one marker in its middle)
      c.sx = c.members.reduce((a, m) => a + m.sx, 0) / c.members.length;
      c.sy = c.members.reduce((a, m) => a + m.sy, 0) / c.members.length;
    } else out.push({ sx: p.sx, sy: p.sy, members: [p] });
  }
  return out.map((c) => ({ ...c, id: c.members.map((m) => m.id).sort().join('+') }));
}

/** Positions on a circle around (cx, cy) for `n` markers spread apart (first at 12 o'clock, clockwise). */
export function spread(n: number, cx: number, cy: number, minGap = 22): { sx: number; sy: number }[] {
  if (n <= 1) return [{ sx: cx, sy: cy }];
  const r = Math.max(minGap, (minGap * n) / (2 * Math.PI));
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return { sx: cx + r * Math.cos(a), sy: cy + r * Math.sin(a) };
  });
}

/** Keyboard on the focused map: + / − zoom about the centre, arrows pan 60 px, 0 (or Home) fits everything. */
export function mapKey(z: Zoom, key: string, w: number, h: number): Zoom | null {
  if (key === '+' || key === '=') return clampPan(zoomAt(z, 1.5, w / 2, h / 2), w, h);
  if (key === '-' || key === '_') return clampPan(zoomAt(z, 1 / 1.5, w / 2, h / 2), w, h);
  if (key === '0' || key === 'Home') return IDENTITY;
  const step = 60;
  if (key === 'ArrowLeft') return clampPan(panBy(z, step, 0), w, h);
  if (key === 'ArrowRight') return clampPan(panBy(z, -step, 0), w, h);
  if (key === 'ArrowUp') return clampPan(panBy(z, 0, step), w, h);
  if (key === 'ArrowDown') return clampPan(panBy(z, 0, -step), w, h);
  return null;
}
