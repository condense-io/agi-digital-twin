/**
 * Exact screen-space framing. The shots' spans are art direction (how much scene to show); before a
 * transition starts, the director projects what the beat will actually show — the car's silhouette hull,
 * plus the model car across its whole lane and drift range, or the lagging measured car — with the real
 * camera, and shrinks / nudges the shot until it all sits inside the region carved around the text.
 * Shots only ever get wider, never tighter, than their art direction.
 */
import * as THREE from 'three';
import type { StageSection } from '@/pages/landing/story';
import { CAR_HULL, LINK_LAG, LINK_LANE, MODEL_LANE, cameraPose, type CamParams, type CameraPose } from './shots';
import { rect, type Rect } from './layout';

/** Where a car stands in the car frame: x (lateral), z (along), yaw. */
export type Placement = readonly [x: number, z: number, yaw: number];

const ORIGIN: readonly Placement[] = [[0, 0, 0]];
/** Model beat: the solid car, and the open-loop car across its lane (±weave) and its whole drift. */
const PAIR: readonly Placement[] = [
  [0, 0, 0],
  [-MODEL_LANE - 0.12, 0.1, 0.03],
  [-MODEL_LANE + 0.12, 0.1, -0.03],
  [-MODEL_LANE - 0.12, -2.0, 0.03],
  [-MODEL_LANE + 0.12, -2.0, -0.03],
];
/** Link outage: the frozen measured car falls up to LINK_LAG behind; the twin drives on in its own lane. */
export const LAGGING: readonly Placement[] = [
  [0, 0, 0],
  [0, -LINK_LAG, 0],
  [LINK_LANE, 0.02, 0],
];

export function beatContent(section: StageSection, index: number): readonly Placement[] {
  if (section === 'twin' && index === 1) return PAIR;
  if (section === 'failures' && index === 4) return LAGGING;
  return ORIGIN;
}

/** Point a three camera at a resolved shot (position, aim, FOV, off-axis lens shift, matrices). */
export function aimCamera(c: CamParams, aspect: number, az: number, el: number, dolly: number, camera: THREE.PerspectiveCamera, pose: CameraPose): void {
  cameraPose(c, aspect, az, el, dolly, pose);
  camera.position.set(pose.px, pose.py, pose.pz);
  camera.lookAt(pose.tx, pose.ty, pose.tz);
  camera.fov = pose.fov;
  camera.aspect = aspect;
  camera.near = 0.1;
  camera.far = 900;
  camera.updateProjectionMatrix();
  camera.projectionMatrix.elements[8] = pose.shiftX;
  camera.projectionMatrix.elements[9] = pose.shiftY;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.updateMatrixWorld();
}

/** Screen box (px) of a car's silhouette hull under `world` (its root's matrixWorld). Allocation-free. */
export function hullRect(world: THREE.Matrix4, camera: THREE.Camera, w: number, h: number, v: THREE.Vector3, out: Rect): Rect {
  out.x0 = out.y0 = Infinity;
  out.x1 = out.y1 = -Infinity;
  for (const p of CAR_HULL) {
    v.set(p[0], p[1], p[2]).applyMatrix4(world).project(camera);
    const x = ((v.x + 1) / 2) * w;
    const y = ((1 - v.y) / 2) * h;
    if (x < out.x0) out.x0 = x;
    if (x > out.x1) out.x1 = x;
    if (y < out.y0) out.y0 = y;
    if (y > out.y1) out.y1 = y;
  }
  return out;
}

const cam = new THREE.PerspectiveCamera();
const pose = {} as CameraPose;
const m = new THREE.Matrix4();
const q = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const pos = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1);
const v = new THREE.Vector3();
const box = rect(0, 0, 0, 0);

/** Union screen box of the placements under shot `c` (px). */
export function contentRect(c: CamParams, content: readonly Placement[], w: number, h: number, out: Rect): Rect {
  aimCamera(c, w / h, c.az, c.el, 1, cam, pose);
  out.x0 = out.y0 = Infinity;
  out.x1 = out.y1 = -Infinity;
  for (const [x, z, yaw] of content) {
    m.compose(pos.set(x, 0, z), q.setFromAxisAngle(up, yaw), one);
    hullRect(m, cam, w, h, v, box);
    out.x0 = Math.min(out.x0, box.x0);
    out.y0 = Math.min(out.y0, box.y0);
    out.x1 = Math.max(out.x1, box.x1);
    out.y1 = Math.max(out.y1, box.y1);
  }
  return out;
}

const union = rect(0, 0, 0, 0);

/**
 * Widen (never tighten) and shift the shot until `content` fits `region` (px) with `margin` to spare on
 * each axis. Mutates the span and the lens-shift region of `c`.
 */
export function fitShot(c: CamParams, content: readonly Placement[], region: Rect, w: number, h: number, margin = 0.06): void {
  const rw = (region.x1 - region.x0) * (1 - margin);
  const rh = (region.y1 - region.y0) * (1 - margin);
  if (rw <= 0 || rh <= 0) return;
  for (let it = 0; it < 8; it++) {
    contentRect(c, content, w, h, union);
    const k = Math.max((union.x1 - union.x0) / rw, (union.y1 - union.y0) / rh);
    if (k > 1.002) {
      c.span *= k;
      c.spanH *= k;
      continue;
    }
    const inset = (region.x1 - region.x0 - rw) / 2;
    const insetY = (region.y1 - region.y0 - rh) / 2;
    let dx = 0;
    let dy = 0;
    if (union.x0 < region.x0 + inset) dx = region.x0 + inset - union.x0;
    else if (union.x1 > region.x1 - inset) dx = region.x1 - inset - union.x1;
    if (union.y0 < region.y0 + insetY) dy = region.y0 + insetY - union.y0;
    else if (union.y1 > region.y1 - insetY) dy = region.y1 - insetY - union.y1;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const nx = (dx / w) * 2;
    const ny = -(dy / h) * 2;
    c.x0 += nx;
    c.x1 += nx;
    c.y0 += ny;
    c.y1 += ny;
  }
}
