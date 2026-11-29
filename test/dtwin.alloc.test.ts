/**
 * The effects layer's per-frame update allocates nothing. Kept alone in its
 * own file: other tests in the same module graph change V8's inlining decisions and add noise to the heap reading.
 */
import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { EffectSpan } from '@/story/contracts';
import { buildCarRig } from '@/three/car/buildCarRig';
import { createEffectsLayer } from '@/three/twin/effects';
import type { EffectsFrame } from '@/three/twin/effectsApi';

const FX: EffectSpan[] = [
  { id: 'fx1', fromS: 0, toS: 100, effect: { kind: 'part-highlight', part: 'hv-battery', tone: 'warning', label: 'Pack 41 °C' } },
  { id: 'fx2', fromS: 0, toS: 100, effect: { kind: 'part-isolated', part: 'obd-port', label: 'OBD port isolated' } },
  { id: 'fx3', fromS: 0, toS: 100, effect: { kind: 'flow', from: 'hv-battery', to: 'drive-motor', tone: 'info', label: 'Traction' } },
  { id: 'fx4', fromS: 0, toS: 100, effect: { kind: 'ar-callout', part: 'battery-coolant-loop', tone: 'alarm', title: 'Coolant flow too low', detail: 'Pump at 100 %, flow 2.1 L/min' } },
  { id: 'fx5', fromS: 0, toS: 100, effect: { kind: 'dial-warning', tone: 'alarm', title: 'Battery temperature high', detail: 'Motor current reduced to 60 %', dtc: 'P0A7E', lamp: 'BTEMP' } },
];

describe('dtwin effects layer allocations', () => {
  it('update() allocates nothing when called repeatedly with the same inputs', () => {
    const scene = new THREE.Scene();
    const world = new THREE.Group();
    scene.add(world);
    const rig = buildCarRig('physical');
    world.add(rig.root);
    const camera = new THREE.PerspectiveCamera(40, 1100 / 520, 0.1, 500);
    camera.position.set(6.5, 3.2, 7.5);
    camera.lookAt(0, 0.6, 0);
    camera.updateMatrixWorld();
    scene.updateMatrixWorld(true);
    const layer = createEffectsLayer({ scene, world, setObstacles: () => {}, invalidate: () => {} });
    const f: EffectsFrame = { t: 10, now: 100.37, reduced: false, inCabin: false, rig, camera, width: 1100, height: 520, focusPart: null };
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as (() => void) | undefined;
    expect(typeof gc).toBe('function');
    for (let i = 0; i < 20000; i++) layer.update(FX, f);
    let growth = Infinity;
    for (let r = 0; r < 5; r++) {
      gc!();
      const h0 = process.memoryUsage().heapUsed;
      for (let i = 0; i < 10000; i++) layer.update(FX, f);
      growth = Math.min(growth, process.memoryUsage().heapUsed - h0);
    }
    expect(growth).toBeLessThan(32 * 1024);
    layer.dispose();
  });
});
