import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { restPose } from '@/core/pose';
import { RIDE_HEIGHT_IDS, SENSOR_IDS, USS_IDS } from '@/core/sensors';
import { SENSOR_ANCHORS, VEHICLE, WHEEL_CENTERS } from '@/core/vehicleSpec';
import { countDraws } from '@/three/car/batch';
import { applyPose, buildCarRig, Q1_HARDPOINTS } from '@/three/car/buildCarRig';
import { CONCEPT_CREDIT } from '@/three/car/credits';
import { buildGltfRig, type ConceptManifest } from '@/three/car/gltfRig';
import type { CarRig } from '@/three/car/types';
import { loadConceptInNode } from './glbNode';

const R = VEHICLE.wheelRadius;

/** World position of a point given in a wheel's spin-pivot space. */
function onWheel(rig: CarRig, i: number, y: number, z: number) {
  rig.root.updateMatrixWorld(true);
  return rig.spinPivots[i]!.localToWorld(new THREE.Vector3(0, y, z));
}

describe('applyPose: wheels', () => {
  const rig = buildCarRig('physical');

  it('forward motion rolls every wheel positively about +X (contact point moves back, top moves forward)', () => {
    const pose = restPose({ hover: 0 });
    pose.wheelSpin = [0.4, 0.4, 0.4, 0.4];
    applyPose(rig, pose, 0);
    for (let i = 0; i < 4; i++) {
      expect(rig.spinPivots[i]!.rotation.x).toBeGreaterThan(0);
      const c = WHEEL_CENTERS[i]!;
      expect(onWheel(rig, i, -R, 0).z).toBeLessThan(c[2]); // contact patch swept backwards
      expect(onWheel(rig, i, R, 0).z).toBeGreaterThan(c[2]); // top of the tyre swept forwards
    }
  });

  it('reversing spins negatively', () => {
    const pose = restPose({ hover: 0 });
    pose.wheelSpin = [-0.4, -0.4, -0.4, -0.4];
    applyPose(rig, pose, 0);
    for (let i = 0; i < 4; i++) {
      expect(rig.spinPivots[i]!.rotation.x).toBeLessThan(0);
      expect(onWheel(rig, i, R, 0).z).toBeLessThan(WHEEL_CENTERS[i]![2]);
    }
  });

  it('Ackermann: the inner front wheel steers more than the outer one, for both turn directions', () => {
    for (const steer of [0.05, 0.3, -0.05, -0.3]) {
      applyPose(rig, restPose({ steer }), 0);
      const fl = rig.steerPivots[0]!.rotation.y;
      const fr = rig.steerPivots[1]!.rotation.y;
      expect(Math.sign(fl)).toBe(Math.sign(steer));
      expect(Math.sign(fr)).toBe(Math.sign(steer));
      const inner = steer > 0 ? fl : fr; // left turn: the left wheel is inside
      const outer = steer > 0 ? fr : fl;
      expect(Math.abs(inner)).toBeGreaterThan(Math.abs(outer));
      // the two angles share one turn centre on this rig's wheelbase / track
      const L = rig.hardpoints.wheelbase;
      const t = rig.hardpoints.track;
      expect(L / Math.tan(fl) + t / 2).toBeCloseTo(L / Math.tan(fr) - t / 2, 6);
      // rear wheels never steer
      expect(rig.steerPivots[2]!.rotation.y).toBe(0);
      expect(rig.steerPivots[3]!.rotation.y).toBe(0);
    }
  });

  it('wheel centres ride at the rig hardpoints plus the suspension lift', () => {
    const pose = restPose();
    pose.wheelLift = [0.03, -0.02, 0, 0.05];
    applyPose(rig, pose, 0);
    for (let i = 0; i < 4; i++) expect(rig.carriers[i]!.position.y).toBeCloseTo(rig.hardpoints.wheelCenters[i]![1] + pose.wheelLift[i]!, 9);
  });

  it('spin is scaled by the rig tyre radius so the tyre surface speed matches the simulation', () => {
    const big: CarRig = { ...rig, hardpoints: { ...Q1_HARDPOINTS, wheelRadius: 0.384, track: 1.95, wheelbase: 2.8 } };
    const dist = 1.7; // metres rolled in the simulation
    const pose = restPose();
    pose.wheelSpin = [dist / R, dist / R, dist / R, dist / R];
    applyPose(big, pose, 0);
    for (let i = 0; i < 4; i++) {
      const rot = big.spinPivots[i]!.rotation.x;
      expect(rot).toBeCloseTo((dist / R) * (R / 0.384), 9);
      expect(rot * 0.384).toBeCloseTo(dist, 9); // arc length on the rendered tyre = distance travelled
    }
    // Ackermann on that rig's own geometry
    applyPose(big, restPose({ steer: 0.25 }), 0);
    const fl = big.steerPivots[0]!.rotation.y;
    const fr = big.steerPivots[1]!.rotation.y;
    expect(2.8 / Math.tan(fl) + 1.95 / 2).toBeCloseTo(2.8 / Math.tan(fr) - 1.95 / 2, 6);
  });

  it('turns the steering wheel about its column, anticlockwise from the driver for a left turn', () => {
    const top = new THREE.Vector3(0, 0.18, 0);
    applyPose(rig, restPose({ steeringWheel: 0 }), 0);
    rig.root.updateMatrixWorld(true);
    const a = rig.steeringWheel.localToWorld(top.clone());
    applyPose(rig, restPose({ steeringWheel: 0.6 }), 0);
    rig.root.updateMatrixWorld(true);
    const b = rig.steeringWheel.localToWorld(top.clone());
    expect(b.x).toBeGreaterThan(a.x + 0.05); // 12 o'clock moves to the car's left (+X)
  });
});

describe('q1 rig', () => {
  it('meets its draw-call budgets (physical ≤ 22 with the expanded suite, ghost ≤ 10) and exposes cabin + anchors', () => {
    for (const [variant, budget] of [
      ['physical', 22],
      ['ghost', 10],
    ] as const) {
      const rig = buildCarRig(variant);
      const pose = restPose();
      pose.lamps.low = true;
      applyPose(rig, pose, 0);
      expect(countDraws(rig.root).calls).toBeLessThanOrEqual(budget);
      expect(rig.model).toBe('q1');
      expect(rig.cabin.clusterMount.name).toBe('screen_cluster');
      expect(rig.body.getObjectByName('eye_driver')).toBeTruthy();
      expect(rig.anchors['imu.ay']).toEqual(SENSOR_ANCHORS.imu);
      for (const k of Object.keys(SENSOR_ANCHORS)) expect(rig.anchors[k]).toEqual(SENSOR_ANCHORS[k]);
      rig.dispose();
    }
  });

  it('keeps per-module and per-pod handles live after merging (one draw, independent glow)', () => {
    const rig = buildCarRig('physical');
    expect(rig.modules).toHaveLength(8);
    // module 5 sits under the q1 bms.mod5 anchor (the pin and the glow coincide)
    const a = SENSOR_ANCHORS['bms.mod5']!;
    const nearest = rig.modules.map((m, i) => [m.position.distanceTo(new THREE.Vector3(...a)), i] as const).sort((x, y) => x[0] - y[0])[0]!;
    expect(nearest[1]).toBe(4);
    expect(Object.keys(rig.sensorPods)).toEqual(expect.arrayContaining(['imu', 'gnss', 'radar', 'camera', 'sas', 'bms.pack', 'uss.rear']));
    for (const name of ['lamp_drl', 'lamp_low_L', 'lamp_brake_L', 'lamp_brake_R']) expect(rig.body.getObjectByName(name)).toBeTruthy();
    rig.dispose();
  });

  it('carries an anchor for every exposed sensor id, and visible hardware for the expanded suite', () => {
    const rig = buildCarRig('physical');
    for (const id of SENSOR_IDS) {
      const a = rig.anchors[id];
      expect(a, id).toBeDefined();
      expect(a!.every(Number.isFinite), id).toBe(true);
    }
    const pods = Object.keys(rig.sensorPods);
    expect(pods).toEqual(
      expect.arrayContaining([...USS_IDS, ...RIDE_HEIGHT_IDS, 'pedal.acc', 'pedal.brk', 'motor.temp', 'inv.temp', 'cool.pump', 'cool.flow', 'cool.tin', 'bms.vmin', 'hv.iso', 'amb.temp', 'lv.batt']),
    );
    // the ultrasonic discs sit on the bumper faces, numbered left (+X) to right
    for (const bank of ['r', 'f'] as const) {
      const xs = [1, 2, 3, 4].map((i) => rig.sensorPods[`uss.${bank}${i}`]!.position.x);
      expect(xs).toEqual([...xs].sort((p, q) => q - p));
      for (let i = 1; i <= 4; i++) expect(Math.abs(rig.sensorPods[`uss.${bank}${i}`]!.position.z)).toBeGreaterThanOrEqual(VEHICLE.length / 2);
    }
    // ride-height links ride between the body and each lower arm: they stretch when the wheel drops
    const link = rig.root.getObjectByName('rh_link_0')!;
    expect(link).toBeTruthy();
    applyPose(rig, restPose(), 0);
    const rest = link.scale.y;
    const drop = restPose();
    drop.wheelLift = [-0.05, 0, 0, 0];
    applyPose(rig, drop, 0);
    expect(link.scale.y).toBeGreaterThan(rest);
    rig.dispose();
  });
});

describe('concept (glTF) rig', () => {
  let src: Awaited<ReturnType<typeof loadConceptInNode>>;
  let phys: CarRig;
  let ghost: CarRig;
  beforeAll(async () => {
    src = await loadConceptInNode();
    phys = buildGltfRig(src.gltf, src.manifest, 'physical');
    ghost = buildGltfRig(src.gltf, src.manifest, 'ghost');
  });

  it('takes its hardpoints from the model (origin at mid-wheelbase on the ground)', () => {
    const hp = phys.hardpoints;
    const d = src.manifest.dimensions;
    expect(hp.wheelRadius).toBe(d.wheelRadius);
    expect(hp.wheelbase).toBeCloseTo(d.wheelbase, 2);
    expect(hp.track).toBeCloseTo(d.trackFront, 2);
    const zs = hp.wheelCenters.map((c) => c[2]);
    expect((zs[0]! + zs[2]!) / 2).toBeCloseTo(0, 2);
    for (const c of hp.wheelCenters) expect(c[1]).toBeCloseTo(d.wheelRadius, 2); // wheels on the ground
  });

  it('meets its draw-call budgets (physical ≤ 22 with the expanded suite, ghost ≤ 12) from 112 source draws', () => {
    const pose = restPose();
    pose.lamps.low = true;
    applyPose(phys, pose, 0);
    applyPose(ghost, pose, 0);
    expect(countDraws(phys.root).calls).toBeLessThanOrEqual(22);
    expect(countDraws(ghost.root).calls).toBeLessThanOrEqual(12);
  });

  it('carries the expanded suite on its own parts: every exposed sensor id anchored, pods and ride-height links', () => {
    for (const id of SENSOR_IDS) {
      const a = phys.anchors[id];
      expect(a, id).toBeDefined();
      expect(a!.every(Number.isFinite), id).toBe(true);
      expect(ghost.anchors[id], id).toEqual(a);
    }
    expect(Object.keys(phys.sensorPods)).toEqual(
      expect.arrayContaining([...USS_IDS, ...RIDE_HEIGHT_IDS, 'pedal.acc', 'pedal.brk', 'motor.temp', 'inv.temp', 'cool.pump', 'cool.flow', 'cool.tin', 'bms.vmin', 'hv.iso', 'amb.temp', 'lv.batt']),
    );
    // parking sensors sit in its own bumper skins (probed), left to right, outer ones set back on the curve
    const hp = phys.hardpoints;
    const zF = (hp.wheelCenters[0][2] + hp.wheelCenters[1][2]) / 2;
    const zR = (hp.wheelCenters[2][2] + hp.wheelCenters[3][2]) / 2;
    for (const bank of ['f', 'r'] as const) {
      const a = [1, 2, 3, 4].map((i) => phys.anchors[`uss.${bank}${i}`]!);
      expect(a.map((p) => p[0])).toEqual([...a.map((p) => p[0])].sort((p, q) => q - p));
      for (const p of a) {
        if (bank === 'f') expect(p[2]).toBeGreaterThan(zF + 0.5);
        else expect(p[2]).toBeLessThan(zR - 0.5);
      }
      expect(Math.abs(a[0]![2])).toBeLessThanOrEqual(Math.abs(a[1]![2]) + 1e-6);
    }
    // ride-height housings at its corners (each nearer its own wheel than any other), the drive unit at the rear
    RIDE_HEIGHT_IDS.forEach((id, i) => {
      const a = new THREE.Vector3(...phys.anchors[id]!);
      const d = hp.wheelCenters.map((c) => a.distanceTo(new THREE.Vector3(...c)));
      expect(d.indexOf(Math.min(...d)), id).toBe(i);
    });
    expect(phys.anchors['motor.temp']![2]).toBeLessThan(0);
    for (let i = 0; i < 4; i++) expect(phys.root.getObjectByName(`rh_link_${i}`), `rh_link_${i}`).toBeTruthy();
  });

  it('provides an anchor for every q1 sensor id (incl. imu sub-channels) and cabin data', () => {
    for (const k of [...Object.keys(SENSOR_ANCHORS), 'imu.ay', 'imu.gz']) {
      const a = phys.anchors[k];
      expect(a, k).toBeDefined();
      expect(a!.every(Number.isFinite), k).toBe(true);
      expect(ghost.anchors[k]).toEqual(a); // both variants place hotspots identically
    }
    const n = new THREE.Vector3(...phys.cabin.windshieldNormal);
    expect(n.length()).toBeCloseTo(1, 6);
    expect(n.y).toBeGreaterThan(0.3); // outward = up and forward
    expect(phys.cabin.eye[1]).toBeGreaterThan(0.6);
    // the eye is inside the cabin, behind the windshield and above the floor
    expect(phys.cabin.eye[2]).toBeLessThan(phys.cabin.windshieldCenter[2]);
  });

  it('scales wheel spin to its 0.384 m tyres and steers the wheel about its own column', () => {
    const pose = restPose();
    pose.wheelSpin = [2, 2, 2, 2];
    pose.steeringWheel = 0.6;
    applyPose(phys, pose, 0);
    expect(phys.spinPivots[0]!.rotation.x).toBeCloseTo(2 * (R / 0.384), 9);
    // the rig's rotation axis (local Z of steering_wheel) is the model's column axis, pointing away from the driver
    const cyl = src.gltf.scene.getObjectByName(src.manifest.rig.steeringWheel.node)!;
    src.gltf.scene.updateMatrixWorld(true);
    const column = new THREE.Vector3(0, 1, 0).applyQuaternion(cyl.getWorldQuaternion(new THREE.Quaternion()));
    phys.root.updateMatrixWorld(true);
    const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(phys.steeringWheel.parent!.getWorldQuaternion(new THREE.Quaternion()));
    expect(axis.dot(column)).toBeCloseTo(-1, 6);
  });

  it('carries the CC BY attribution used on the pages', () => {
    const dir = fileURLToPath(new URL('../public/models/', import.meta.url));
    const m = JSON.parse(fs.readFileSync(`${dir}carconcept.manifest.json`, 'utf8')) as ConceptManifest;
    expect(CONCEPT_CREDIT.attribution).toBe(m.attribution);
    expect(m.license).toBe('CC-BY-4.0');
  });
});
