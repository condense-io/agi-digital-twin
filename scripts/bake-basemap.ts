/**
 * Bakes the offline /fleet basemap from OpenStreetMap (Overpass API) into public/fleet/basemap.json.
 * Run once: `pnpm bake:basemap` (Node >= 22.6). The app never contacts OpenStreetMap at runtime.
 * Data: © OpenStreetMap contributors (ODbL), https://www.openstreetmap.org/copyright
 *
 * Output coordinates are the fleet map's local plane (km east / north of 12.97 N, 77.59 E; see
 * src/pages/fleet/geo.ts, duplicated here because scripts cannot import .ts files), as integers in
 * units of `unit` km (5 m), polylines flattened to [x0, y0, x1, y1, ...].
 */
import { mkdirSync, writeFileSync } from 'node:fs';

const BBOX = { s: 12.86, w: 77.49, n: 13.07, e: 77.63 };
const LAT0 = 12.97;
const LON0 = 77.59;
const UNIT = 0.005; // km
const TOLERANCE_KM = 0.008; // Douglas-Peucker, 8 m
const MIN_PARK_KM2 = 0.05;
const MAX_PLACES = 25;

const rad = (LAT0 * Math.PI) / 180;
const KY = (111_132.92 - 559.82 * Math.cos(2 * rad) + 1.175 * Math.cos(4 * rad)) / 1000;
const KX = (111_412.84 * Math.cos(rad) - 93.5 * Math.cos(3 * rad)) / 1000;
type Pt = [number, number];
const project = (lat: number, lon: number): Pt => [(lon - LON0) * KX, (lat - LAT0) * KY];
const LIM = { minX: (BBOX.w - LON0) * KX - 0.5, maxX: (BBOX.e - LON0) * KX + 0.5, minY: (BBOX.s - LAT0) * KY - 0.5, maxY: (BBOX.n - LAT0) * KY + 0.5 };
const inside = (p: Pt) => p[0] >= LIM.minX && p[0] <= LIM.maxX && p[1] >= LIM.minY && p[1] <= LIM.maxY;

interface Geom {
  lat: number;
  lon: number;
}
interface Member {
  type: string;
  role?: string;
  geometry?: Geom[];
}
interface El {
  type: 'way' | 'relation' | 'node';
  tags?: Record<string, string>;
  geometry?: Geom[];
  members?: Member[];
  lat?: number;
  lon?: number;
}

function dp(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a]!;
    const [bx, by] = pts[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let max = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i]![0] - dx * pts[i]![1] + bx * ay - by * ax) / len;
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (idx >= 0 && max > tol) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const flat = (pts: Pt[]): number[] => {
  const out: number[] = [];
  let px = NaN;
  let py = NaN;
  for (const [x, y] of pts) {
    const ix = Math.round(x / UNIT);
    const iy = Math.round(y / UNIT);
    if (ix === px && iy === py) continue;
    out.push(ix, iy);
    px = ix;
    py = iy;
  }
  return out;
};

const area = (r: Pt[]) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
};

/** Split a polyline wherever it leaves the padded bounding box. */
function clip(pts: Pt[]): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  for (const p of pts) {
    if (inside(p)) cur.push(p);
    else {
      if (cur.length > 1) out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** Join open outer ways of a multipolygon into closed rings (endpoint matching). */
function rings(ways: Pt[][]): Pt[][] {
  const key = (p: Pt) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
  const pool = ways.map((w) => [...w]);
  const done: Pt[][] = [];
  while (pool.length) {
    let ring = pool.pop()!;
    for (let guard = 0; guard < 500 && key(ring[0]!) !== key(ring[ring.length - 1]!); guard++) {
      const end = key(ring[ring.length - 1]!);
      const i = pool.findIndex((w) => key(w[0]!) === end || key(w[w.length - 1]!) === end);
      if (i < 0) break;
      const w = pool.splice(i, 1)[0]!;
      ring = key(w[0]!) === end ? ring.concat(w.slice(1)) : ring.concat(w.slice(0, -1).reverse());
    }
    if (ring.length > 3 && key(ring[0]!) === key(ring[ring.length - 1]!)) done.push(ring);
  }
  return done;
}

const toPts = (g: Geom[]): Pt[] => g.map((n) => project(n.lat, n.lon));

async function main() {
  const b = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;
  const query = `[out:json][timeout:180];(
way["highway"~"^(motorway|trunk|primary|secondary)$"](${b});
way["natural"="water"](${b});
relation["natural"="water"](${b});
way["leisure"="park"](${b});
relation["leisure"="park"](${b});
node["place"~"^(suburb|neighbourhood)$"](${b});
);out geom;`;
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'User-Agent': 'QUANTARA-basemap-bake/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'data=' + encodeURIComponent(query),
  });
  if (!res.ok) throw new Error(`Overpass ${res.status} ${await res.text()}`);
  const { elements } = (await res.json()) as { elements: El[] };

  const CLASS: Record<string, number> = { secondary: 0, primary: 1, trunk: 2, motorway: 2 };
  const roads: { c: number; n?: string; p: number[] }[] = [];
  const water: number[][] = [];
  const parks: number[][] = [];
  const places: { n: string; x: number; y: number; r: number }[] = [];

  const polygon = (geoms: Pt[][], minKm2: number, into: number[][]) => {
    for (const r of geoms) {
      if (area(r) < minKm2) continue;
      // a closed ring has identical endpoints: simplify its two halves separately
      const m = r.length >> 1;
      const s = [...dp(r.slice(0, m + 1), TOLERANCE_KM), ...dp(r.slice(m), TOLERANCE_KM).slice(1)];
      if (s.length >= 4) into.push(flat(s));
    }
  };

  for (const el of elements) {
    const t = el.tags ?? {};
    if (el.type === 'node' && t.place && el.lat !== undefined && el.lon !== undefined && t.name) {
      const [x, y] = project(el.lat, el.lon);
      if (inside([x, y])) places.push({ n: t.name, x: Math.round(x / UNIT), y: Math.round(y / UNIT), r: t.place === 'suburb' ? 0 : 1 });
    } else if (el.type === 'way' && t.highway && el.geometry) {
      for (const seg of clip(toPts(el.geometry))) {
        const p = flat(dp(seg, TOLERANCE_KM));
        if (p.length >= 4) roads.push({ c: CLASS[t.highway] ?? 0, ...(t.highway !== 'secondary' && (t.ref || t.name) ? { n: t.ref ?? t.name } : {}), p });
      }
    } else if (el.type === 'way' && el.geometry && (t.natural === 'water' || t.leisure === 'park')) {
      const r = toPts(el.geometry);
      if (t.natural === 'water') polygon([r], 0.002, water);
      else polygon([r], MIN_PARK_KM2, parks);
    } else if (el.type === 'relation' && el.members) {
      const outers = el.members.filter((m) => m.type === 'way' && m.role === 'outer' && m.geometry).map((m) => toPts(m.geometry!));
      if (t.natural === 'water') polygon(rings(outers), 0.002, water);
      else if (t.leisure === 'park') polygon(rings(outers), MIN_PARK_KM2, parks);
    }
  }

  // ~25 area labels: suburbs first, then neighbourhoods, one per name
  const seen = new Set<string>();
  const labels = places
    .sort((a, b) => a.r - b.r)
    .filter((p) => !seen.has(p.n) && !!seen.add(p.n))
    .slice(0, MAX_PLACES)
    .map(({ n, x, y }) => ({ n, x, y }));

  const out = { attribution: '© OpenStreetMap contributors (ODbL)', unit: UNIT, origin: { lat: LAT0, lon: LON0 }, roads, water, parks, places: labels };
  mkdirSync('public/fleet', { recursive: true });
  const json = JSON.stringify(out);
  writeFileSync('public/fleet/basemap.json', json);
  console.log(`basemap.json ${(json.length / 1024).toFixed(0)} KB: ${roads.length} road segments, ${water.length} water, ${parks.length} parks, ${labels.length} labels`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
