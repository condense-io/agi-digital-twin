import * as THREE from 'three';

/**
 * Draw-call batching for car rigs.
 *
 * Every renderable part is merged per (island, material). A batch whose parts all hang off one rigid
 * "bone" (body, a spin pivot, the steering wheel…) becomes a plain Mesh under that object. A batch that
 * spans several moving parts becomes a SkinnedMesh with ONE bone per vertex ("rigid skinning"): the wheel
 * tyres of all four corners, or the springs that stretch every frame, still cost a single draw call while
 * each piece follows its own Object3D. Bones are THREE.Bone children (identity) of those Object3Ds, so
 * posing code keeps writing plain rotations/positions/scales and three updates the skeleton during render.
 */

/** Extra per-part data carried into the merged geometry. */
export interface PartExtras {
  /** Vertex colour (only used when the batch has `color`). */
  color?: THREE.ColorRepresentation;
  /** Integer group id written to the `aGroup` attribute (lamps, modules, pods); −1 = none. */
  group?: number;
  /** UV set that feeds the batch's `uv1` (AO) channel: 0 = uv, 1 = uv1. */
  aoChannel?: 0 | 1;
}

export interface BatchAttributes {
  uv?: boolean;
  /** AO coordinates (from uv or uv1 per part, see PartExtras.aoChannel). */
  uv1?: boolean;
  color?: boolean;
  group?: boolean;
}

interface Part extends PartExtras {
  geometry: THREE.BufferGeometry;
  /** geometry → root space (rest pose) */
  rootMatrix: THREE.Matrix4;
  bone: THREE.Object3D;
  renderOrder: number;
  raycast: boolean;
}

interface Group {
  island: string;
  material: THREE.Material;
  attrs: BatchAttributes;
  parts: Part[];
}

const _m = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const IDENTITY = new THREE.Matrix4();
const NO_RAYCAST = () => {};

/** Vertex attributes a material reads (maps → uv, aoMap → uv1, vertexColors → color, group shaders → aGroup). */
function requiredAttributes(m: THREE.Material): BatchAttributes {
  const s = m as THREE.MeshPhysicalMaterial;
  return {
    uv: !!(s.map || s.normalMap || s.roughnessMap || s.metalnessMap || s.emissiveMap || s.alphaMap || s.clearcoatNormalMap),
    uv1: !!s.aoMap,
    color: !!m.vertexColors,
    group: !!m.userData.groupAttribute,
  };
}

/** Shared empty geometry for proxy handles (never rendered, never hit). */
export const EMPTY_GEOMETRY = new THREE.BufferGeometry();

/**
 * A live handle that keeps the old per-part API (name, position, material) without a draw call: its
 * material is invisible and its geometry empty. Batches read the handle's material every frame.
 */
export function proxyHandle(name: string, material: THREE.Material, parent: THREE.Object3D, position?: THREE.Vector3Like): THREE.Mesh {
  material.visible = false;
  const m = new THREE.Mesh(EMPTY_GEOMETRY, material);
  m.name = name;
  m.userData.proxy = true;
  m.raycast = NO_RAYCAST;
  if (position) m.position.set(position.x, position.y, position.z);
  parent.add(m);
  return m;
}

/** Merge parts into one indexed geometry (positions/normals baked into each part's bone space). */
function mergeParts(parts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; part: Part; boneIndex: number }[], attrs: BatchAttributes, skinned: boolean) {
  let nv = 0;
  let ni = 0;
  for (const { geometry: g } of parts) {
    const p = g.getAttribute('position');
    nv += p.count;
    ni += g.index ? g.index.count : p.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const uv = attrs.uv ? new Float32Array(nv * 2) : null;
  const uv1 = attrs.uv1 ? new Float32Array(nv * 2) : null;
  const col = attrs.color ? new Float32Array(nv * 3) : null;
  const grp = attrs.group ? new Float32Array(nv) : null;
  const sIdx = skinned ? new Uint16Array(nv * 4) : null;
  const sW = skinned ? new Float32Array(nv * 4) : null;
  const index = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const c = new THREE.Color();
  let vo = 0;
  let io = 0;
  for (const { geometry: g, matrix, part, boneIndex } of parts) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
    const t0 = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const t1 = g.getAttribute('uv1') as THREE.BufferAttribute | undefined;
    _nm.getNormalMatrix(matrix);
    const flip = matrix.determinant() < 0;
    if (col) c.set(part.color ?? 0xffffff);
    const aoSrc = part.aoChannel === 0 ? t0 : (t1 ?? t0);
    for (let i = 0; i < p.count; i++) {
      const o = vo + i;
      _v.fromBufferAttribute(p, i).applyMatrix4(matrix);
      pos[o * 3] = _v.x;
      pos[o * 3 + 1] = _v.y;
      pos[o * 3 + 2] = _v.z;
      if (n) _n.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize();
      else _n.set(0, 1, 0);
      nor[o * 3] = _n.x;
      nor[o * 3 + 1] = _n.y;
      nor[o * 3 + 2] = _n.z;
      if (uv && t0) {
        uv[o * 2] = t0.getX(i);
        uv[o * 2 + 1] = t0.getY(i);
      }
      if (uv1 && aoSrc) {
        uv1[o * 2] = aoSrc.getX(i);
        uv1[o * 2 + 1] = aoSrc.getY(i);
      }
      if (col) {
        col[o * 3] = c.r;
        col[o * 3 + 1] = c.g;
        col[o * 3 + 2] = c.b;
      }
      if (grp) grp[o] = part.group ?? -1;
      if (sIdx && sW) {
        sIdx[o * 4] = boneIndex;
        sW[o * 4] = 1;
      }
    }
    if (g.index) {
      const src = g.index;
      for (let k = 0; k < src.count; k += 3) {
        const a = src.getX(k) + vo;
        const b = src.getX(k + 1) + vo;
        const d = src.getX(k + 2) + vo;
        index[io++] = a;
        index[io++] = flip ? d : b;
        index[io++] = flip ? b : d;
      }
    } else {
      for (let k = 0; k < p.count; k += 3) {
        index[io++] = vo + k;
        index[io++] = vo + (flip ? k + 2 : k + 1);
        index[io++] = vo + (flip ? k + 1 : k + 2);
      }
    }
    vo += p.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (uv1) geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (grp) geo.setAttribute('aGroup', new THREE.BufferAttribute(grp, 1));
  if (sIdx && sW) {
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(sW, 4));
  }
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}

/**
 * Collects parts, then builds one draw per (island, material).
 * Islands keep parts apart that must stay separately switchable (e.g. the ghost steering wheel, which
 * stays visible in the cabin while the rest of the ghost body is hidden).
 */
export class BatchBuilder {
  private groups = new Map<string, Group>();
  private boneIdx = new Map<THREE.Object3D, number>();
  private boneTargets: THREE.Object3D[] = [];
  skeleton: THREE.Skeleton | null = null;
  readonly meshes: THREE.Mesh[] = [];

  constructor(readonly root: THREE.Object3D) {
    this.registerBone(root);
  }

  /** Mark an Object3D as a rigid bone: parts below it (and above the next bone) follow it. */
  registerBone(o: THREE.Object3D): number {
    let i = this.boneIdx.get(o);
    if (i === undefined) {
      i = this.boneTargets.length;
      this.boneTargets.push(o);
      this.boneIdx.set(o, i);
      o.userData.rigBone = true;
    }
    return i;
  }

  private boneOf(o: THREE.Object3D): THREE.Object3D {
    let p: THREE.Object3D | null = o;
    while (p) {
      if (this.boneIdx.has(p)) return p;
      p = p.parent;
    }
    return this.root;
  }

  /**
   * Add an authored mesh that already sits in the rig hierarchy (rest pose). It is detached afterwards;
   * its geometry is disposed by build() unless `keepGeometry`.
   */
  addMesh(mesh: THREE.Mesh, island = 'main', attrs: BatchAttributes = {}, extras: PartExtras = {}) {
    mesh.updateWorldMatrix(true, false);
    const material = mesh.material as THREE.Material;
    this.push(island, material, attrs, {
      ...extras,
      geometry: mesh.geometry,
      rootMatrix: this.rootSpace(mesh.matrixWorld),
      bone: this.boneOf(mesh),
      renderOrder: mesh.renderOrder,
      raycast: true,
    });
    mesh.parent?.remove(mesh);
  }

  /** Add a free geometry with a root-space matrix, attached to `bone` (registered on demand). */
  addGeometry(
    geometry: THREE.BufferGeometry,
    rootMatrix: THREE.Matrix4,
    bone: THREE.Object3D,
    material: THREE.Material,
    island = 'main',
    attrs: BatchAttributes = {},
    extras: PartExtras & { renderOrder?: number; raycast?: boolean } = {},
  ) {
    this.registerBone(bone);
    this.push(island, material, attrs, {
      ...extras,
      geometry,
      rootMatrix: rootMatrix.clone(),
      bone,
      renderOrder: extras.renderOrder ?? 0,
      raycast: extras.raycast ?? true,
    });
  }

  private rootSpace(world: THREE.Matrix4) {
    this.root.updateWorldMatrix(true, false);
    return _inv.copy(this.root.matrixWorld).invert().multiply(world).clone();
  }

  private push(island: string, material: THREE.Material, attrs: BatchAttributes, part: Part) {
    const key = `${island}|${material.uuid}`;
    const need = requiredAttributes(material);
    let g = this.groups.get(key);
    if (!g) {
      g = { island, material, attrs: {}, parts: [] };
      this.groups.set(key, g);
    }
    g.attrs.uv ||= attrs.uv || need.uv;
    g.attrs.uv1 ||= attrs.uv1 || need.uv1;
    g.attrs.color ||= attrs.color || need.color;
    g.attrs.group ||= attrs.group || need.group;
    g.parts.push(part);
  }

  /**
   * Build every batch. `skinParent(island)` receives multi-bone (skinned) batches; `pad` (m) inflates their
   * rest-pose bounding sphere to cover suspension travel / door swing.
   */
  build(skinParent: (island: string) => THREE.Object3D, opts: { pad?: number; raycastSkinned?: boolean } = {}): THREE.Mesh[] {
    this.root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const boneRest = this.boneTargets.map((b) => new THREE.Matrix4().multiplyMatrices(rootInv, b.matrixWorld));
    const disposed = new Set<THREE.BufferGeometry>();
    for (const g of this.groups.values()) {
      const bones = new Set(g.parts.map((p) => p.bone));
      const renderOrder = Math.max(...g.parts.map((p) => p.renderOrder));
      if (bones.size === 1) {
        const bone = g.parts[0]!.bone;
        const bi = this.boneIdx.get(bone)!;
        const inv = new THREE.Matrix4().copy(boneRest[bi]!).invert();
        const geo = mergeParts(
          g.parts.map((p) => ({ geometry: p.geometry, matrix: new THREE.Matrix4().multiplyMatrices(inv, p.rootMatrix), part: p, boneIndex: 0 })),
          g.attrs,
          false,
        );
        geo.computeBoundingSphere();
        geo.computeBoundingBox();
        const mesh = new THREE.Mesh(geo, g.material);
        mesh.name = `batch_${g.island}_${g.material.name || 'mat'}`;
        mesh.renderOrder = renderOrder;
        if (!g.parts.some((p) => p.raycast)) mesh.raycast = NO_RAYCAST;
        bone.add(mesh);
        this.meshes.push(mesh);
      } else {
        const skeleton = this.ensureSkeleton();
        const geo = mergeParts(
          g.parts.map((p) => {
            const bi = this.boneIdx.get(p.bone)!;
            const inv = new THREE.Matrix4().copy(boneRest[bi]!).invert();
            return { geometry: p.geometry, matrix: new THREE.Matrix4().multiplyMatrices(inv, p.rootMatrix), part: p, boneIndex: bi };
          }),
          g.attrs,
          true,
        );
        const parent = skinParent(g.island);
        const mesh = new THREE.SkinnedMesh(geo, g.material);
        mesh.name = `batch_${g.island}_${g.material.name || 'mat'}`;
        mesh.renderOrder = renderOrder;
        parent.add(mesh);
        mesh.bind(skeleton, IDENTITY);
        // rest-pose bounds in the parent's space (bones move only a little relative to it)
        const pInv = new THREE.Matrix4().multiplyMatrices(rootInv, parent.matrixWorld).invert();
        const box = new THREE.Box3();
        const pb = new THREE.Box3();
        for (const p of g.parts) {
          if (!p.geometry.boundingBox) p.geometry.computeBoundingBox();
          pb.copy(p.geometry.boundingBox!).applyMatrix4(_m.multiplyMatrices(pInv, p.rootMatrix));
          box.union(pb);
        }
        mesh.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
        mesh.boundingSphere.radius += opts.pad ?? 0.35;
        mesh.boundingBox = box.expandByScalar(opts.pad ?? 0.35);
        if (!opts.raycastSkinned || !g.parts.some((p) => p.raycast)) mesh.raycast = NO_RAYCAST;
        this.meshes.push(mesh);
      }
      for (const p of g.parts) {
        if (p.geometry !== EMPTY_GEOMETRY && !p.geometry.userData.keep && !disposed.has(p.geometry)) {
          disposed.add(p.geometry);
          p.geometry.dispose();
        }
      }
    }
    this.groups.clear();
    return this.meshes;
  }

  private ensureSkeleton(): THREE.Skeleton {
    if (this.skeleton) return this.skeleton;
    const bones = this.boneTargets.map((t) => {
      const b = new THREE.Bone();
      b.name = `${t.name || 'node'}_bone`;
      t.add(b);
      return b;
    });
    this.skeleton = new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4()));
    return this.skeleton;
  }

  dispose() {
    for (const m of this.meshes) m.geometry.dispose();
    this.skeleton?.dispose();
  }
}

// ───────────────────────── shader patches ─────────────────────────

type Patch = (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void;
const PATCHES = new WeakMap<THREE.Material, { key: string; fn: Patch }[]>();

/**
 * Compose onBeforeCompile patches on a material (stable program cache key from the patch keys).
 * Function source text is NOT used as the key, so differently patched materials never share programs.
 */
export function addPatch(mat: THREE.Material, key: string, fn: Patch): void {
  let list = PATCHES.get(mat);
  if (!list) {
    list = [];
    PATCHES.set(mat, list);
    const l = list;
    mat.onBeforeCompile = (sh, r) => {
      for (const p of l) p.fn(sh, r);
    };
    mat.customProgramCacheKey = () => `qp:${l.map((p) => p.key).join('|')}`;
  }
  if (!list.some((p) => p.key === key)) {
    list.push({ key, fn });
    mat.needsUpdate = true;
  }
}

/** One bone per vertex: 4 texel fetches instead of 16 (the default chunk blends four bones). */
const RIGID_SKINBASE = /* glsl */ `
#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
#endif`;
const RIGID_SKINNORMAL = /* glsl */ `
#ifdef USE_SKINNING
	mat4 skinMatrix = bindMatrixInverse * boneMatX * bindMatrix;
	objectNormal = vec4( skinMatrix * vec4( objectNormal, 0.0 ) ).xyz;
	#ifdef USE_TANGENT
		objectTangent = vec4( skinMatrix * vec4( objectTangent, 0.0 ) ).xyz;
	#endif
#endif`;
const RIGID_SKINNING = /* glsl */ `
#ifdef USE_SKINNING
	transformed = ( bindMatrixInverse * ( boneMatX * ( bindMatrix * vec4( transformed, 1.0 ) ) ) ).xyz;
#endif`;

export function rigidSkinning(mat: THREE.Material): THREE.Material {
  addPatch(mat, 'rigid', (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <skinbase_vertex>', RIGID_SKINBASE)
      .replace('#include <skinnormal_vertex>', RIGID_SKINNORMAL)
      .replace('#include <skinning_vertex>', RIGID_SKINNING);
  });
  return mat;
}

/** Count what a renderer would draw for this subtree (visible meshes/lines with visible materials). */
export function countDraws(root: THREE.Object3D): { calls: number; triangles: number } {
  let calls = 0;
  let triangles = 0;
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return;
    const r = o as THREE.Mesh;
    if ((r.isMesh || (o as THREE.LineSegments).isLine || (o as THREE.Points).isPoints) && r.geometry) {
      const mats = Array.isArray(r.material) ? r.material : [r.material];
      const geo = r.geometry;
      const count = geo.index ? geo.index.count : (geo.getAttribute('position')?.count ?? 0);
      if (count > 0) {
        for (const m of mats) {
          if (!m?.visible) continue;
          calls++;
          if (r.isMesh) triangles += count / 3;
        }
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return { calls, triangles: Math.round(triangles) };
}
