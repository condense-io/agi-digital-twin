import * as THREE from 'three';
import { VEHICLE } from '@/core/vehicleSpec';

/**
 * Lofted body for the brandless Q1 (car-local: +Z forward, +X left, +Y up, metres).
 *
 * The shell is swept from cross-sections along Z. Each section is one fixed-topology polyline
 * (roof → greenhouse → shoulder → door → cladding → wheel-arch notch → floor), so the sides carry real
 * curvature (tumblehome, shoulder, plan-view rounding) and studio reflections sweep across them —
 * unlike a flat side-profile extrusion. Wheel arches are notches that open where the arch curve rises
 * above the floor line. Vertex positions/normals are shared by three index-only geometries:
 * paint, glass (windscreen, side and rear windows) and trim (cladding, arch liners, floor).
 */

const ZF = VEHICLE.length / 2; // 2.0
const ZR = -VEHICLE.length / 2;
const AXLE = VEHICLE.wheelbase / 2;

const ss = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Monotone cubic (Fritsch–Carlson) through [z, y] points: no overshoot on the silhouette. */
function monotone(pts: readonly [number, number][]) {
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const d: number[] = [];
  const m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!));
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / d[i]!;
    const b = m[i + 1]! / d[i]!;
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * d[i]!;
      m[i + 1] = t * b * d[i]!;
    }
  }
  return (x: number) => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs[n - 1]!) return ys[n - 1]!;
    let i = 0;
    while (x > xs[i + 1]!) i++;
    const h = xs[i + 1]! - xs[i]!;
    const t = (x - xs[i]!) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i]! +
      (t3 - 2 * t2 + t) * h * m[i]! +
      (-2 * t3 + 3 * t2) * ys[i + 1]! +
      (t3 - t2) * h * m[i + 1]!
    );
  };
}

/** Side silhouette (top line). The windscreen passes just ahead of the forward-camera anchor. */
export const yTop = monotone([
  [ZR, 0.94],
  [-1.96, 1.05],
  [-1.88, 1.13],
  [-1.7, 1.33],
  [-1.48, 1.5],
  [-1.22, 1.56],
  [-0.6, 1.588],
  [0.1, 1.578],
  [0.44, 1.536],
  [0.66, 1.36],
  [0.86, 1.15],
  [1.02, 1.012],
  [1.3, 0.975],
  [1.62, 0.93],
  [1.84, 0.886],
  [1.94, 0.852],
  [ZF, 0.8],
]);

export const yBottom = (z: number) => 0.21 + 0.15 * ss(1.66, ZF, z) + 0.16 * ss(-1.66, ZR, z);
const yBelt = (z: number) => 1.035 + 0.07 * Math.min(1, Math.max(0, (1.0 - z) / 2.9));
const Y_SILL = 0.45;
const CLAD = 0.05;
const ARCH_HALF = 0.47;
const ARCH_TOP = 0.8;
const W_INNER = 0.6;

/** Plan-view half-width at the widest (shoulder) line, with rounded corners front and rear. */
export function wMax(z: number): number {
  const w = VEHICLE.width / 2;
  if (z > 1.58) return 0.64 + (w - 0.64) * Math.sqrt(Math.max(0, 1 - ((z - 1.58) / (ZF - 1.58 + 1e-3)) ** 2));
  if (z < -1.6) return 0.68 + (w - 0.68) * Math.sqrt(Math.max(0, 1 - ((z + 1.6) / (-1.6 - ZR + 1e-3)) ** 2));
  return w;
}

/** Wheel-arch opening top (superellipse around each axle), or the floor line outside the arches. */
export function yArch(z: number): number {
  const yb = yBottom(z);
  for (const a of [AXLE, -AXLE]) {
    const t = Math.abs(z - a) / ARCH_HALF;
    if (t < 1) return Math.max(yb, yb + (ARCH_TOP - yb) * Math.pow(1 - Math.pow(t, 2.4), 1 / 2.4));
  }
  return yb;
}

type Seg = 'top' | 'corner' | 'band' | 'shoulder' | 'side' | 'clad' | 'notch' | 'wall' | 'floor';
interface SegDef {
  seg: Seg;
  n: number; // intervals
}
const SEGS: readonly SegDef[] = [
  { seg: 'top', n: 7 },
  { seg: 'corner', n: 4 },
  { seg: 'band', n: 2 },
  { seg: 'shoulder', n: 4 },
  { seg: 'side', n: 5 },
  { seg: 'clad', n: 1 },
  { seg: 'notch', n: 1 },
  { seg: 'wall', n: 1 },
  { seg: 'floor', n: 3 },
];
/** Hard creases: a duplicated vertex (separate normals) before these segments. */
const CREASE_BEFORE = new Set<Seg>(['clad', 'notch', 'wall', 'floor']);

/** Half cross-section (x ≥ 0, i.e. the car's left side), from roof centre to floor centre. */
function halfSection(z: number) {
  const yt = yTop(z);
  const yb = yBottom(z);
  const wm = wMax(z);
  const crown = 0.035;
  const rc = 0.06;
  const beltRaw = yBelt(z);
  const band = Math.max(0, yt - crown - rc - beltRaw);
  const yBeltE = yt - crown - rc - band;
  const wBelt = wm - 0.075;
  const wt = lerp(wBelt - 0.03, 0.66, ss(0, 0.2, band));
  const ySh = yBeltE - 0.085;
  const ya = yArch(z);
  const ySideEnd = Math.max(Y_SILL, ya + CLAD);
  const wSideBot = wm - 0.035;

  const pts: { x: number; y: number; seg: Seg }[] = [];
  const push = (seg: Seg, x: number, y: number) => pts.push({ seg, x, y });
  const S = Object.fromEntries(SEGS.map((s) => [s.seg, s.n])) as Record<Seg, number>;

  // top (roof / bonnet / windscreen), slight transverse crown
  for (let k = 0; k <= S.top; k++) {
    const x = (wt - rc) * (k / S.top);
    push('top', x, yt - crown * (x / wt) ** 2);
  }
  // rounded roof/bonnet edge: quadratic Bézier into the greenhouse
  {
    const p0x = wt - rc;
    const p0y = yt - crown * (p0x / wt) ** 2;
    const p1x = wt;
    const p1y = yt - crown;
    const p2x = wt + 0.012;
    const p2y = yt - crown - rc;
    for (let k = 1; k <= S.corner; k++) {
      const t = k / S.corner;
      const a = (1 - t) * (1 - t);
      const b = 2 * (1 - t) * t;
      const c = t * t;
      push('corner', a * p0x + b * p1x + c * p2x, a * p0y + b * p1y + c * p2y);
    }
  }
  // greenhouse band (side glass), leaning in: tumblehome
  {
    const x0 = wt + 0.012;
    const y0 = yt - crown - rc;
    for (let k = 1; k <= S.band; k++) {
      const t = k / S.band;
      push('band', lerp(x0, wBelt, t), lerp(y0, yBeltE, t));
    }
  }
  // shoulder: out to the widest line
  for (let k = 1; k <= S.shoulder; k++) {
    const t = k / S.shoulder;
    const e = Math.sin((t * Math.PI) / 2);
    push('shoulder', lerp(wBelt, wm, e), lerp(yBeltE, ySh, t * t));
  }
  // door surface: gentle convexity, tucking in toward the sill
  for (let k = 1; k <= S.side; k++) {
    const t = k / S.side;
    push('side', wm - 0.03 * t * t, lerp(ySh, ySideEnd, t));
  }
  // cladding (crease): down to the arch edge / floor line
  push('clad', wm - 0.03, ySideEnd);
  push('clad', wSideBot, ya);
  // arch liner top (crease), inner wall (crease), floor (crease)
  push('notch', wSideBot, ya);
  push('notch', W_INNER, ya);
  push('wall', W_INNER, ya);
  push('wall', W_INNER, yb);
  push('floor', W_INNER, yb);
  for (let k = 1; k <= S.floor; k++) push('floor', W_INNER * (1 - k / S.floor), yb);
  return pts;
}

export type BodyMaterialSlot = 'paint' | 'glass' | 'trim';

const inRange = (z: number, a: number, b: number) => z > a && z < b;
/** Window and pillar layout: windscreen, front/rear door glass, quarter glass, tailgate glass. */
function slotFor(seg: Seg, zc: number): BodyMaterialSlot {
  switch (seg) {
    case 'top':
      return inRange(zc, 0.47, 0.985) || inRange(zc, -1.86, -1.46) ? 'glass' : 'paint';
    case 'band':
      return inRange(zc, 0.06, 0.93) || inRange(zc, -0.92, -0.04) || inRange(zc, -1.42, -1.02) ? 'glass' : 'paint';
    case 'corner':
    case 'shoulder':
    case 'side':
      return 'paint';
    default:
      return 'trim';
  }
}

/** Station z values: dense through arches, nose and tail, plus exact stops at every material edge. */
function stations(): number[] {
  const zs = new Set<number>();
  for (let z = ZR; z <= ZF + 1e-6; z += 0.04) zs.add(+z.toFixed(4));
  for (const a of [AXLE, -AXLE]) for (let t = -1; t <= 1.0001; t += 0.05) zs.add(+(a + t * ARCH_HALF).toFixed(4));
  for (let k = 0; k <= 8; k++) {
    zs.add(+(ZF - 0.012 * k * k * 0.5).toFixed(4));
    zs.add(+(ZR + 0.012 * k * k * 0.5).toFixed(4));
  }
  for (const z of [0.47, 0.985, -1.86, -1.46, 0.06, 0.93, -0.92, -0.04, -1.42, -1.02]) zs.add(z);
  return [...zs].filter((z) => z >= ZR && z <= ZF).sort((a, b) => a - b);
}

export interface BodyGeometries {
  paint: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
}

export function buildBodyGeometries(): BodyGeometries {
  const zs = stations();
  const half = halfSection(0);
  // full loop: right side (mirrored, reversed: floor centre → roof centre) then left side (roof → floor).
  // Creases duplicate a vertex so normals split there.
  const proto: { seg: Seg; side: 1 | -1; idx: number; dup: boolean }[] = [];
  const addHalf = (side: 1 | -1) => {
    const order = side === 1 ? half.map((_, i) => i) : half.map((_, i) => half.length - 1 - i);
    for (const i of order) {
      if (side === -1 && i === 0) continue; // roof centre shared by both halves
      proto.push({ seg: half[i]!.seg, side, idx: i, dup: false });
    }
  };
  addHalf(-1);
  addHalf(1);
  // insert duplicates at seams between segments that should be hard
  const loop: typeof proto = [];
  for (let k = 0; k < proto.length; k++) {
    const p = proto[k]!;
    const prev = proto[k - 1];
    if (prev && prev.seg !== p.seg) {
      const hardSeg = prev.side === 1 ? p.seg : prev.seg;
      if (CREASE_BEFORE.has(hardSeg) && half[p.idx]!.x === half[prev.idx]!.x && half[p.idx]!.y === half[prev.idx]!.y) {
        // coincident boundary point: second copy starts a new smoothing group
        loop.push({ ...p, dup: true });
        continue;
      }
    }
    loop.push(p);
  }
  const ring = loop.length;
  const pos = new Float32Array(zs.length * ring * 3);
  zs.forEach((z, s) => {
    const h = halfSection(z);
    loop.forEach((p, j) => {
      const q = h[p.idx]!;
      const o = (s * ring + j) * 3;
      pos[o] = q.x * p.side;
      pos[o + 1] = q.y;
      pos[o + 2] = z;
    });
  });

  const idx: Record<BodyMaterialSlot, number[]> = { paint: [], glass: [], trim: [] };
  for (let s = 0; s < zs.length - 1; s++) {
    const zc = (zs[s]! + zs[s + 1]!) / 2;
    for (let j = 0; j < ring - 1; j++) {
      const a = loop[j]!;
      const b = loop[j + 1]!;
      if (b.dup) continue; // zero-width quad at a crease
      // segment owning this interval: the one away from the roof centre on each side
      const seg = b.side === 1 ? b.seg : a.seg;
      const slot = slotFor(seg, zc);
      const i0 = s * ring + j;
      const i1 = i0 + 1;
      const i2 = i0 + ring;
      const i3 = i2 + 1;
      idx[slot].push(i0, i2, i1, i1, i2, i3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const all = [...idx.paint, ...idx.glass, ...idx.trim];
  geo.setIndex(all);
  geo.computeVertexNormals();
  const normal = geo.getAttribute('normal') as THREE.BufferAttribute;

  // end caps: flat fans (own vertices, flat normals), part of the paint
  const caps = capGeometry(pos, ring, zs.length);

  const make = (list: number[], extra?: THREE.BufferGeometry) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', geo.getAttribute('position'));
    g.setAttribute('normal', normal);
    g.setIndex(list);
    if (!extra) return g;
    return mergeIndexed(g, extra);
  };
  const out = { paint: make(idx.paint, caps), glass: make(idx.glass), trim: make(idx.trim) };
  geo.dispose();
  for (const g of Object.values(out)) g.computeBoundingSphere();
  return out;
}

function capGeometry(pos: Float32Array, ring: number, nStations: number): THREE.BufferGeometry {
  const verts: number[] = [];
  const norms: number[] = [];
  const index: number[] = [];
  for (const [s, dir] of [
    [nStations - 1, 1],
    [0, -1],
  ] as const) {
    let cx = 0;
    let cy = 0;
    const z = pos[(s * ring) * 3 + 2]!;
    for (let j = 0; j < ring; j++) {
      cx += pos[(s * ring + j) * 3]!;
      cy += pos[(s * ring + j) * 3 + 1]!;
    }
    cx /= ring;
    cy /= ring;
    const base = verts.length / 3;
    verts.push(cx, cy, z);
    norms.push(0, 0, dir);
    for (let j = 0; j < ring; j++) {
      verts.push(pos[(s * ring + j) * 3]!, pos[(s * ring + j) * 3 + 1]!, z);
      norms.push(0, 0, dir);
    }
    for (let j = 0; j < ring - 1; j++) {
      const a = base + 1 + j;
      const b = base + 2 + j;
      if (dir === 1) index.push(base, b, a);
      else index.push(base, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  g.setIndex(index);
  return g;
}

/** Merge two indexed geometries with position + normal into a new standalone geometry. */
function mergeIndexed(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const ia = a.getIndex()!.array;
  const ib = b.getIndex()!.array;
  // compact `a` to only the vertices it references
  const remap = new Map<number, number>();
  const P: number[] = [];
  const N: number[] = [];
  const pa = a.getAttribute('position');
  const na = a.getAttribute('normal');
  const I: number[] = [];
  for (let k = 0; k < ia.length; k++) {
    const v = ia[k]!;
    let r = remap.get(v);
    if (r === undefined) {
      r = P.length / 3;
      remap.set(v, r);
      P.push(pa.getX(v), pa.getY(v), pa.getZ(v));
      N.push(na.getX(v), na.getY(v), na.getZ(v));
    }
    I.push(r);
  }
  const off = P.length / 3;
  const pb = b.getAttribute('position');
  const nb = b.getAttribute('normal');
  for (let v = 0; v < pb.count; v++) {
    P.push(pb.getX(v), pb.getY(v), pb.getZ(v));
    N.push(nb.getX(v), nb.getY(v), nb.getZ(v));
  }
  for (let k = 0; k < ib.length; k++) I.push(ib[k]! + off);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setIndex(I);
  a.dispose();
  b.dispose();
  return g;
}
