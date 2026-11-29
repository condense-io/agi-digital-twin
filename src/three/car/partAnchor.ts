/**
 * Where a part sits on a rig, in the rig's car-local frame (the frame of SENSOR_ANCHORS: +Z forward, +X left, +Y up,
 * origin on the ground at mid-wheelbase). On the Q1 it is the catalogue anchor; on other models it moves with the
 * rig's own copy of the part's nearest sensor anchor. To world space: rig.body.localToWorld(v) (follows body pitch
 * and roll) or rig.root.localToWorld(v).
 */
import * as THREE from 'three';
import { SENSOR_ANCHORS } from '@/core/vehicleSpec';
import type { PartId } from '@/story/contracts';
import { PARTS } from '@/story/parts';
import type { CarRig } from './types';

export function partAnchorLocal(part: PartId, rig: CarRig | null, out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
  const p = PARTS[part];
  out.set(p.anchor[0], p.anchor[1], p.anchor[2]);
  if (rig && rig.model !== 'q1') {
    const own = rig.anchors[p.sensor];
    const q1 = SENSOR_ANCHORS[p.sensor];
    if (own && q1) out.set(out.x + own[0] - q1[0], out.y + own[1] - q1[1], out.z + own[2] - q1[2]);
  }
  return out;
}
