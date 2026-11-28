/**
 * Offline basemap (baked from OpenStreetMap by scripts/bake-basemap.ts into public/fleet/basemap.json): roads,
 * water, parks and area labels in the fleet map's local plane. Loaded lazily once, drawn to a canvas under the
 * SVG (one draw per view change, no React work per frame). © OpenStreetMap contributors (ODbL).
 */
export interface Basemap {
  attribution: string;
  /** km per integer step. */
  unit: number;
  roads: { c: number; n?: string; p: number[] }[];
  water: number[][];
  parks: number[][];
  places: { n: string; x: number; y: number }[];
}

let cache: Promise<Basemap | null> | null = null;

const valid = (b: unknown): b is Basemap => {
  const o = b as Basemap | null;
  return !!o && typeof o.unit === 'number' && Array.isArray(o.roads) && Array.isArray(o.water) && Array.isArray(o.parks) && Array.isArray(o.places);
};

/** Fetch the baked basemap once (same-origin file); null when it is missing (the map then shows only the grid). */
export function loadBasemap(): Promise<Basemap | null> {
  cache ??= fetch(`${import.meta.env.BASE_URL}fleet/basemap.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j: unknown) => (valid(j) ? j : null))
    .catch(() => null);
  return cache;
}

/** Plane → screen: sx = a·x + e, sy = −a·y + f (km). */
export interface Affine {
  a: number;
  e: number;
  f: number;
}

const ROAD = [
  { w: 0.8, c: 'rgb(110 140 190 / 0.30)' },
  { w: 1.2, c: 'rgb(130 160 210 / 0.45)' },
  { w: 1.8, c: 'rgb(150 180 230 / 0.55)' },
];

function path(ctx: CanvasRenderingContext2D, p: number[], k: number, t: Affine, close: boolean) {
  const s = t.a * k;
  ctx.moveTo(p[0]! * s + t.e, -p[1]! * s + t.f);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i]! * s + t.e, -p[i + 1]! * s + t.f);
  if (close) ctx.closePath();
}

/** Draw the basemap into `ctx` (CSS-pixel space; the caller applies the device pixel ratio). */
export function drawBasemap(ctx: CanvasRenderingContext2D, bm: Basemap, t: Affine, w: number, h: number, zoomK: number) {
  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // a cheap view cull: a polyline is skipped when its first point is far outside (long roads still draw)
  const pad = 400;
  const near = (p: number[]) => {
    const x = p[0]! * bm.unit * t.a + t.e;
    const y = -p[1]! * bm.unit * t.a + t.f;
    return x > -pad - w && x < w * 2 + pad && y > -pad - h && y < h * 2 + pad;
  };
  ctx.fillStyle = 'rgb(18 56 104 / 0.55)';
  ctx.beginPath();
  for (const p of bm.water) if (near(p)) path(ctx, p, bm.unit, t, true);
  ctx.fill();
  ctx.fillStyle = 'rgb(63 191 127 / 0.06)';
  ctx.beginPath();
  for (const p of bm.parks) if (near(p)) path(ctx, p, bm.unit, t, true);
  ctx.fill();
  for (let c = 0; c < ROAD.length; c++) {
    ctx.beginPath();
    for (const r of bm.roads) if (r.c === c && near(r.p)) path(ctx, r.p, bm.unit, t, false);
    ctx.strokeStyle = ROAD[c]!.c;
    ctx.lineWidth = ROAD[c]!.w * Math.min(1.8, 0.8 + zoomK * 0.2);
    ctx.stroke();
  }
  // area labels: ~40 % opacity, hidden where they would collide (earlier names win)
  ctx.font = '600 11px Inter Variable, Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgb(167 182 207 / 0.4)';
  const taken: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const pl of bm.places) {
    const x = pl.x * bm.unit * t.a + t.e;
    const y = -pl.y * bm.unit * t.a + t.f;
    if (x < 0 || x > w || y < 0 || y > h) continue;
    const text = pl.n.toUpperCase();
    const tw = ctx.measureText(text).width + 8;
    const box = { x0: x - tw / 2, x1: x + tw / 2, y0: y - 9, y1: y + 9 };
    if (taken.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
    taken.push(box);
    ctx.fillText(text, box.x0 + 4, y);
  }
}
