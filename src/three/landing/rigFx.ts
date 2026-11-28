/**
 * Landing-only effects layered on the shared car rig, without widening its public API:
 * ghost fading / tinting, per-sensor pod highlight, DRL sweep, stale (link-loss) look, module alarm.
 */
import * as THREE from 'three';
import type { CarRig } from '@/three/car';
import { TOKENS } from '@/ui/tokens';
import { SENSOR_ANCHORS } from '@/core/vehicleSpec';

type Mat = THREE.Material & { opacity: number; color?: THREE.Color };

/**
 * Fades a ghost rig (additive Fresnel shell + edges + marks) as one unit; hides it entirely at zero so it
 * costs no draws. `rim` (0..1) turns it into a crisp locked outline over a solid car: the Fresnel rim (the
 * silhouette) strengthens while the inner edges and marks recede, so the overlay never reads as a muddy
 * double image.
 */
export function ghostFader(rig: CarRig, tint?: string, strength = 1) {
  const shell = new Map<Mat, number>();
  const lines = new Map<Mat, number>();
  const rest = new Map<Mat, number>();
  rig.root.traverse((o) => {
    const m = (o as THREE.Mesh).material as Mat | Mat[] | undefined;
    if (!m) return;
    const isLine = (o as THREE.LineSegments).isLineSegments === true;
    for (const mm of Array.isArray(m) ? m : [m]) {
      const into = isLine ? lines : mm.name === 'ghost_shell' ? shell : rest;
      if (!shell.has(mm) && !lines.has(mm) && !rest.has(mm)) into.set(mm, mm.opacity * strength);
      if (tint && mm.color) mm.color.set(tint);
    }
  });
  let lastA = -1;
  let lastR = -1;
  return (alpha: number, rim = 0) => {
    const a = alpha < 0.004 ? 0 : alpha;
    if (a === lastA && rim === lastR) return;
    lastA = a;
    lastR = rim;
    rig.root.visible = a > 0;
    for (const [m, base] of shell) m.opacity = base * a * (1 + 0.9 * rim);
    for (const [m, base] of lines) m.opacity = base * a * (1 - 0.72 * rim);
    for (const [m, base] of rest) m.opacity = base * a * (1 - 0.4 * rim);
  };
}

/**
 * The twin overlay always draws after the solid car (render order), and — while it is locked on, i.e. nearly
 * coincident with it — its Fresnel shell stops testing depth against the solid body: wherever that surface
 * pokes through the 1.2 %-larger shell (a pitch / heave difference at a breaker, the IMU card's dive) the
 * tint would otherwise drop out and flicker. Face-on the shell is all but clear, so only the silhouette rim
 * shows over the car. Edge lines and wheel marks keep their depth test (they would read as an x-ray).
 * Render order and depth test are GL state: no shader is recompiled. Returns a setter, `locked` 0..1.
 */
export function overlayGhost(rig: CarRig): (locked: number) => void {
  const shells: THREE.Material[] = [];
  rig.root.traverse((o) => {
    o.renderOrder += 10; // the solid car's parts use 0–4
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const mm of Array.isArray(m) ? m : m ? [m] : []) if (mm.name === 'ghost_shell' && !shells.includes(mm)) shells.push(mm);
  });
  let last: boolean | null = null;
  return (locked: number) => {
    const free = locked > 0.5;
    if (free === last) return;
    last = free;
    for (const m of shells) m.depthTest = !free;
  };
}

/**
 * Dotted outlines for a ghost rig (the legend's "Model" swatch): its edge lines become dashes a few
 * centimetres long. Call before `ghostFader` (which records the materials). Returns a disposer.
 */
export function dottedGhost(rig: CarRig, color: string): () => void {
  const swapped: [THREE.LineSegments, THREE.Material][] = [];
  rig.root.traverse((o) => {
    const l = o as THREE.LineSegments;
    if (!l.isLineSegments) return;
    const old = l.material as THREE.LineBasicMaterial;
    const m = new THREE.LineDashedMaterial({
      color,
      dashSize: 0.05,
      gapSize: 0.07,
      transparent: true,
      opacity: old.opacity,
      depthWrite: false,
      toneMapped: old.toneMapped,
    });
    l.computeLineDistances();
    l.material = m;
    swapped.push([l, old]);
  });
  return () => {
    for (const [l, old] of swapped) {
      (l.material as THREE.Material).dispose();
      l.material = old;
    }
  };
}

export interface PhysicalFx {
  drl: THREE.Mesh | null;
  drlMat: THREE.MeshStandardMaterial | null;
  lowMat: THREE.MeshStandardMaterial | null;
  beams: THREE.Object3D[];
  edge: THREE.LineBasicMaterial | null;
  pods: Map<string, THREE.MeshStandardMaterial>;
  module5: THREE.MeshStandardMaterial | null;
  dispose(): void;
}

/** Gives every sensor pod its own material (same program, so no extra shader compile) for highlighting. */
export function physicalFx(rig: CarRig): PhysicalFx {
  const drl = (rig.body.getObjectByName('lamp_drl') as THREE.Mesh | undefined) ?? null;
  const low = rig.body.getObjectByName('lamp_low_L') as THREE.Mesh | undefined;
  // the low-beam light pool lies on the road under the root (not the body); the landing keeps it off
  const beams: THREE.Object3D[] = [];
  rig.root.traverse((o) => {
    if (o.name === 'beam') {
      beams.push(o);
      o.userData.enabled = false;
      o.visible = false;
    }
  });
  let edge: THREE.LineBasicMaterial | null = null;
  rig.body.traverse((o) => {
    if (!edge && (o as THREE.LineSegments).isLineSegments) edge = (o as THREE.LineSegments).material as THREE.LineBasicMaterial;
  });
  const originals = new Map<THREE.Mesh, THREE.Material>();
  const pods = new Map<string, THREE.MeshStandardMaterial>();
  for (const [id, obj] of Object.entries(rig.sensorPods)) {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) continue;
    const m = mesh.material as THREE.MeshStandardMaterial;
    originals.set(mesh, m);
    const c = m.clone();
    mesh.material = c;
    pods.set(id, c);
  }
  // the module under the bms.mod5 anchor (the pin and the glow must coincide)
  const a = rig.anchors?.['bms.mod5'] ?? SENSOR_ANCHORS['bms.mod5'];
  let best: THREE.Mesh | undefined;
  let bestD = Infinity;
  for (const m of rig.modules) {
    const d = a ? m.position.distanceToSquared(new THREE.Vector3(a[0], a[1], a[2])) : 0;
    if (d < bestD) {
      bestD = d;
      best = m;
    }
  }
  const module5 = (best?.material as THREE.MeshStandardMaterial | undefined) ?? null;
  return {
    drl,
    drlMat: (drl?.material as THREE.MeshStandardMaterial | undefined) ?? null,
    lowMat: (low?.material as THREE.MeshStandardMaterial | undefined) ?? null,
    beams,
    edge,
    pods,
    module5,
    dispose() {
      for (const [mesh, m] of originals) {
        (mesh.material as THREE.Material).dispose();
        mesh.material = m;
      }
      for (const b of beams) b.userData.enabled = true;
      pods.clear();
    },
  };
}

const ACCENT = new THREE.Color(TOKENS.accent);
const NO_DATA = new THREE.Color(TOKENS.state.NO_DATA);
const SERIES_A = new THREE.Color(TOKENS.seriesA);
const ALARM = new THREE.Color(TOKENS.state.ALARM);

export function setStale(fx: PhysicalFx, k: number) {
  if (!fx.edge) return;
  fx.edge.color.copy(ACCENT).lerp(NO_DATA, k);
  fx.edge.opacity *= 1 - 0.35 * k;
}

/** Module-5 alarm glow; pulses at 1 Hz (WCAG: well under 3 flashes/s). */
export function setModuleAlarm(fx: PhysicalFx, k: number, t: number) {
  const m = fx.module5;
  if (!m) return;
  if (k <= 0.001) {
    m.emissive.copy(SERIES_A);
    m.emissiveIntensity = 0.35;
    return;
  }
  m.emissive.copy(SERIES_A).lerp(ALARM, Math.min(1, k * 1.6));
  m.emissiveIntensity = 0.35 + k * (3.2 + 2.2 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2)));
}

export function highlightPods(fx: PhysicalFx, ids: readonly string[] | null) {
  for (const [id, m] of fx.pods) m.emissiveIntensity = ids && ids.includes(id) ? 4.2 : 0.06;
}
