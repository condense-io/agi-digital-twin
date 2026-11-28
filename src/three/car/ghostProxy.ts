import * as THREE from 'three';
import type { CarRig } from './types';

/**
 * Light twin ghost for the detailed (glTF) model (audit M4).
 *
 * The ghost is drawn as an additive Fresnel silhouette, so it does not need the source mesh density: its
 * shell batches are re-meshed by vertex clustering (every vertex snaps to the mean of its grid cell,
 * collapsed and duplicate triangles are dropped). Vertices are clustered per skinning bone, so wheels keep
 * spinning and doors stay rigid; triangle winding is preserved (the ghost material is front-sided) and the
 * cluster normals are sign-aligned averages of the source normals (the Fresnel term only uses |N·V|).
 * The cell grows until the ghost fits its triangle budget: ~88k → < 25k triangles for the concept model.
 */

export interface GhostProxyOptions {
  /** triangle budget for the whole ghost (all visible meshes) */
  budget?: number;
  /** starting grid cell, metres */
  cell?: number;
  /** only meshes using a material with this name are re-meshed */
  material?: string;
  /** shells below this many triangles are left alone (the ghost steering wheel stays crisp in the cabin) */
  minTriangles?: number;
}

interface Source {
  pos: ArrayLike<number>;
  nor: ArrayLike<number> | null;
  bone: ArrayLike<number> | null; // skinIndex (x component used: rigid skinning)
  index: ArrayLike<number>;
  vertexCount: number;
}

function sourceOf(g: THREE.BufferGeometry): Source | null {
  const p = g.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!p || p.itemSize !== 3) return null;
  const n = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const s = g.getAttribute('skinIndex') as THREE.BufferAttribute | undefined;
  const idx = g.index?.array ?? Uint32Array.from({ length: p.count }, (_, i) => i);
  return { pos: p.array, nor: n?.array ?? null, bone: s ? s.array : null, index: idx, vertexCount: p.count };
}

/** Re-mesh one geometry on a grid of `cell` metres. Returns null if the source has no usable data. */
export function clusterGeometry(g: THREE.BufferGeometry, cell: number): THREE.BufferGeometry | null {
  const src = sourceOf(g);
  if (!src) return null;
  const { pos, nor, bone, index, vertexCount } = src;
  const inv = 1 / cell;
  const clusterOf = new Int32Array(vertexCount);
  const keyToCluster = new Map<string, number>();
  // per-cluster accumulators (grown on demand)
  let cap = 1024;
  let sum = new Float64Array(cap * 3);
  let nsum = new Float64Array(cap * 3);
  let count = new Uint32Array(cap);
  let cbone = new Uint16Array(cap);
  let nClusters = 0;
  for (let v = 0; v < vertexCount; v++) {
    const x = pos[v * 3]!;
    const y = pos[v * 3 + 1]!;
    const z = pos[v * 3 + 2]!;
    const b = bone ? bone[v * 4]! : 0;
    const key = `${b}|${Math.floor(x * inv)}|${Math.floor(y * inv)}|${Math.floor(z * inv)}`;
    let c = keyToCluster.get(key);
    if (c === undefined) {
      c = nClusters++;
      keyToCluster.set(key, c);
      if (c >= cap) {
        cap *= 2;
        const grow = <T extends Float64Array | Uint32Array | Uint16Array>(a: T, n: number): T => {
          const out = new (a.constructor as new (n: number) => T)(n);
          out.set(a);
          return out;
        };
        sum = grow(sum, cap * 3);
        nsum = grow(nsum, cap * 3);
        count = grow(count, cap);
        cbone = grow(cbone, cap);
      }
      cbone[c] = b;
    }
    clusterOf[v] = c;
    const o = c * 3;
    sum[o] = sum[o]! + x;
    sum[o + 1] = sum[o + 1]! + y;
    sum[o + 2] = sum[o + 2]! + z;
    count[c] = count[c]! + 1;
    if (nor) {
      // sign-aligned accumulation: thin double-surfaced panels must not cancel to a zero normal
      const nx = nor[v * 3]!;
      const ny = nor[v * 3 + 1]!;
      const nz = nor[v * 3 + 2]!;
      const s = nsum[o]! * nx + nsum[o + 1]! * ny + nsum[o + 2]! * nz < 0 ? -1 : 1;
      nsum[o] = nsum[o]! + s * nx;
      nsum[o + 1] = nsum[o + 1]! + s * ny;
      nsum[o + 2] = nsum[o + 2]! + s * nz;
    }
  }

  // triangles: drop collapsed ones and exact duplicates (same cycle; opposite windings are both kept)
  const tris: number[] = [];
  const seen = new Set<string>();
  for (let t = 0; t + 2 < index.length; t += 3) {
    const a = clusterOf[index[t]!]!;
    const b = clusterOf[index[t + 1]!]!;
    const c = clusterOf[index[t + 2]!]!;
    if (a === b || b === c || a === c) continue;
    // rotate so the smallest id leads, keeping the cyclic order (= winding)
    const k = a < b ? (a < c ? `${a},${b},${c}` : `${c},${a},${b}`) : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(k)) continue;
    seen.add(k);
    tris.push(a, b, c);
  }

  // compact: only clusters referenced by a kept triangle
  const remap = new Int32Array(nClusters).fill(-1);
  let nv = 0;
  for (const c of tris) if (remap[c] === -1) remap[c] = nv++;
  const outPos = new Float32Array(nv * 3);
  const outNor = new Float32Array(nv * 3);
  const outIdx = nv > 65535 ? new Uint32Array(tris.length) : new Uint16Array(tris.length);
  const outBone = bone ? new Uint16Array(nv * 4) : null;
  const outW = bone ? new Float32Array(nv * 4) : null;
  for (let c = 0; c < nClusters; c++) {
    const o = remap[c]!;
    if (o < 0) continue;
    const n = count[c]!;
    outPos[o * 3] = sum[c * 3]! / n;
    outPos[o * 3 + 1] = sum[c * 3 + 1]! / n;
    outPos[o * 3 + 2] = sum[c * 3 + 2]! / n;
    const nx = nsum[c * 3]!;
    const ny = nsum[c * 3 + 1]!;
    const nz = nsum[c * 3 + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      outNor[o * 3] = nx / len;
      outNor[o * 3 + 1] = ny / len;
      outNor[o * 3 + 2] = nz / len;
    } else outNor[o * 3 + 1] = 1;
    if (outBone && outW) {
      outBone[o * 4] = cbone[c]!;
      outW[o * 4] = 1;
    }
  }
  for (let i = 0; i < tris.length; i++) outIdx[i] = remap[tris[i]!]!;

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  if (nor) out.setAttribute('normal', new THREE.BufferAttribute(outNor, 3));
  if (outBone && outW) {
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(outBone, 4));
    out.setAttribute('skinWeight', new THREE.BufferAttribute(outW, 4));
  }
  out.setIndex(new THREE.BufferAttribute(outIdx, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

const triCount = (g: THREE.BufferGeometry) => (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3;

/** Triangles a rig draws (visible meshes; the hidden pick hulls are skipped). */
export function ghostTriangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.some((x) => x?.visible)) n += triCount(m.geometry);
  });
  return Math.round(n);
}

/**
 * Re-mesh a ghost rig's shell batches in place until the whole ghost fits `budget` triangles.
 * Mesh objects, materials, skeleton bindings and bounds stay as they are; only geometries are swapped
 * (and the replaced ones disposed). Returns the same rig.
 */
export function lightenGhost(rig: CarRig, opts: GhostProxyOptions = {}): CarRig {
  const budget = opts.budget ?? 24_000;
  const matName = opts.material ?? 'ghost_shell';
  const minTris = opts.minTriangles ?? 8000;
  const shells: THREE.Mesh[] = [];
  rig.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !Array.isArray(m.material) && m.material?.name === matName && triCount(m.geometry) > minTris) shells.push(m);
  });
  if (!shells.length) return rig;
  const total = ghostTriangles(rig.root);
  if (total <= budget) return rig;
  const shellTris = shells.reduce((a, m) => a + triCount(m.geometry), 0);
  const keep = Math.max(1000, budget - (total - shellTris)); // what the shells may cost
  const originals = shells.map((m) => m.geometry);
  let cell = opts.cell ?? 0.038;
  let best: THREE.BufferGeometry[] | null = null;
  for (let iter = 0; iter < 8; iter++) {
    const next = originals.map((g) => clusterGeometry(g, cell) ?? g);
    const n = next.reduce((a, g) => a + triCount(g), 0);
    if (best) for (const g of best) if (!originals.includes(g)) g.dispose();
    best = next;
    if (n <= keep) break;
    cell *= Math.max(1.12, Math.sqrt(n / keep)); // triangle count falls roughly with the cell area
  }
  shells.forEach((m, i) => {
    const g = best![i]!;
    if (g === originals[i]) return;
    m.geometry = g;
    originals[i]!.dispose();
  });
  return rig;
}
