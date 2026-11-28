import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { restPose } from '@/core/pose';
import { SENSOR_ANCHORS } from '@/core/vehicleSpec';
import { countDraws } from '@/three/car/batch';
import { applyPose } from '@/three/car/buildCarRig';
import { clusterGeometry, ghostTriangles, lightenGhost } from '@/three/car/ghostProxy';
import { buildGltfRig } from '@/three/car/gltfRig';
import type { CarRig } from '@/three/car/types';
import { loadConceptInNode } from './glbNode';

describe('vertex-clustering re-mesh', () => {
  it('reduces a dense sphere and keeps its size', () => {
    const g = new THREE.SphereGeometry(1, 96, 64);
    const before = g.index!.count / 3;
    const out = clusterGeometry(g, 0.12)!;
    const after = out.index!.count / 3;
    expect(after).toBeLessThan(before / 4);
    out.computeBoundingSphere();
    expect(out.boundingSphere!.radius).toBeGreaterThan(0.9);
    expect(out.boundingSphere!.radius).toBeLessThan(1.05);
    const n = out.getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 4);
  });
});

describe('concept ghost proxy (M4)', () => {
  let full: CarRig;
  let light: CarRig;
  beforeAll(async () => {
    const src = await loadConceptInNode();
    full = buildGltfRig(src.gltf, src.manifest, 'ghost');
    light = lightenGhost(buildGltfRig(src.gltf, src.manifest, 'ghost'));
  }, 60_000);

  it('costs under 25k triangles (from ~88k) with the same draw calls', () => {
    expect(ghostTriangles(full.root)).toBeGreaterThan(60_000);
    expect(ghostTriangles(light.root)).toBeLessThan(25_000);
    const pose = restPose();
    applyPose(light, pose, 0);
    applyPose(full, pose, 0);
    expect(countDraws(light.root).calls).toBe(countDraws(full.root).calls);
  });

  it('keeps the rig contract: anchors, cabin, skinning to valid bones, greenhouse handle', () => {
    for (const k of Object.keys(SENSOR_ANCHORS)) expect(light.anchors[k]).toEqual(full.anchors[k]);
    expect(light.cabin.eye).toEqual(full.cabin.eye);
    let skinned = 0;
    light.root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const si = m.geometry.getAttribute('skinIndex');
      const sw = m.geometry.getAttribute('skinWeight');
      expect(si.count).toBe(m.geometry.getAttribute('position').count);
      for (let i = 0; i < si.count; i++) {
        expect(si.getX(i)).toBeLessThan(m.skeleton.bones.length);
        expect(sw.getX(i)).toBe(1);
      }
      skinned++;
    });
    expect(skinned).toBeGreaterThan(0);
    expect(light.greenhouse.geometry.index!.count / 3).toBeLessThan(full.greenhouse.geometry.index!.count / 3);
  });
});
