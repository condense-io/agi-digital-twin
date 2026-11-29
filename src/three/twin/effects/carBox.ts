/**
 * The car's screen rectangle, for keeping AR cards off the car. rigLocalBox is the same computation as the private
 * rigBox in runtime.ts (copied: runtime.ts is frozen), cached once per rig.
 */
import * as THREE from 'three';
import type { CarRig } from '@/three/car';
import type { EffectsFrame } from '@/three/twin/effectsApi';
import type { Rect } from '@/three/twin/labelLayout';

const BOX = new WeakMap<CarRig, THREE.Box3>();

/** Rig-root-local bounding box of what the rig draws (body, wheels; not the beam pool, pick hulls or cluster screen). */
export function rigLocalBox(rig: CarRig): THREE.Box3 {
  let box = BOX.get(rig);
  if (box) return box;
  box = new THREE.Box3();
  rig.root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(rig.root.matrixWorld).invert();
  const v = new THREE.Vector3();
  const bb = new THREE.Box3();
  const m = new THREE.Matrix4();
  const target = box;
  rig.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.name === 'beam' || mesh.name === 'pick_hull' || mesh.name === 'cluster_screen') return;
    if (Array.isArray(mesh.material) || !mesh.material?.visible) return;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos || pos.count === 0) return;
    const sk = mesh as THREE.SkinnedMesh;
    const si = mesh.geometry.getAttribute('skinIndex');
    if (sk.isSkinnedMesh && sk.skeleton && si) {
      const mats = sk.skeleton.bones.map((b) => new THREE.Matrix4().multiplyMatrices(rootInv, b.matrixWorld));
      const stride = pos.count > 20000 ? 3 : 1;
      for (let i = 0; i < pos.count; i += stride) target.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(mats[si.getX(i)] ?? m.identity()));
    } else {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      target.union(bb.copy(mesh.geometry.boundingBox!).applyMatrix4(m.multiplyMatrices(rootInv, mesh.matrixWorld)));
    }
  });
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -2.4), new THREE.Vector3(1, 1.5, 2.4));
  BOX.set(rig, box);
  return box;
}

const _c = new THREE.Vector3();

/**
 * Project the rig box into canvas css px (inflated by 4 px) into `out`. False when a corner is behind the camera
 * (the car fills the view): callers then treat the car as absent. Allocation-free after the first call per rig.
 */
export function projectRigRect(rig: CarRig, f: EffectsFrame, out: Rect): boolean {
  const b = rigLocalBox(rig);
  const camera = f.camera;
  rig.root.updateWorldMatrix(true, false);
  out.x0 = out.y0 = Infinity;
  out.x1 = out.y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    _c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(rig.root.matrixWorld).project(camera);
    if (_c.z <= -1 || _c.z >= 1) return false;
    const x = (_c.x * 0.5 + 0.5) * f.width;
    const y = (-_c.y * 0.5 + 0.5) * f.height;
    if (x < out.x0) out.x0 = x;
    if (x > out.x1) out.x1 = x;
    if (y < out.y0) out.y0 = y;
    if (y > out.y1) out.y1 = y;
  }
  out.x0 -= 4;
  out.y0 -= 4;
  out.x1 += 4;
  out.y1 += 4;
  return true;
}
