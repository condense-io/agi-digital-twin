/**
 * Local map projection for the fleet view (no tile servers): an equirectangular plane around Bengaluru.
 * Over a ~20 km city extent the scale error of this projection is < 0.1 %, so distances on the
 * plane read as kilometres. x = east, y = north (km); screen y grows downwards.
 */
export interface Plane {
  lat0: number;
  lon0: number;
  /** km per degree of longitude / latitude at lat0. */
  kx: number;
  ky: number;
}

export const BENGALURU = { lat: 12.97, lon: 77.59 } as const;

export function makePlane(lat0: number = BENGALURU.lat, lon0: number = BENGALURU.lon): Plane {
  const rad = (lat0 * Math.PI) / 180;
  // WGS-84 metres per degree (series expansion), in km
  const ky = (111_132.92 - 559.82 * Math.cos(2 * rad) + 1.175 * Math.cos(4 * rad)) / 1000;
  const kx = (111_412.84 * Math.cos(rad) - 93.5 * Math.cos(3 * rad)) / 1000;
  return { lat0, lon0, kx, ky };
}

export function toKm(p: Plane, lat: number, lon: number): { x: number; y: number } {
  return { x: (lon - p.lon0) * p.kx, y: (lat - p.lat0) * p.ky };
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Bounds of the points, padded and snapped outwards to `snapKm` so small moves never re-frame the map. */
export function boundsOf(points: readonly { x: number; y: number }[], padKm = 1, snapKm = 2): Bounds {
  if (!points.length) return { minX: -5, maxX: 5, minY: -5, maxY: 5 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const snapDown = (v: number) => Math.floor(v / snapKm) * snapKm;
  const snapUp = (v: number) => Math.ceil(v / snapKm) * snapKm;
  return { minX: snapDown(minX - padKm), maxX: snapUp(maxX + padKm), minY: snapDown(minY - padKm), maxY: snapUp(maxY + padKm) };
}

export interface View {
  /** px per km */
  scale: number;
  /** screen position of the plane origin */
  ox: number;
  oy: number;
  width: number;
  height: number;
}

/** Fit bounds into a w × h viewport (uniform scale, centred). */
export function fitView(b: Bounds, width: number, height: number, marginPx = 16): View {
  const w = Math.max(1, width - 2 * marginPx);
  const h = Math.max(1, height - 2 * marginPx);
  const scale = Math.min(w / Math.max(1e-6, b.maxX - b.minX), h / Math.max(1e-6, b.maxY - b.minY));
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return { scale, ox: width / 2 - cx * scale, oy: height / 2 + cy * scale, width, height };
}

export const project = (v: View, x: number, y: number) => ({ px: v.ox + x * v.scale, py: v.oy - y * v.scale });

/** A grid spacing (km) that gives roughly `target` lines across `rangeKm`. */
export function gridStep(rangeKm: number, target = 8): number {
  const raw = rangeKm / Math.max(1, target);
  let best = 1;
  for (const s of [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100]) if (Math.abs(Math.log(s / raw)) < Math.abs(Math.log(best / raw))) best = s;
  return best;
}
