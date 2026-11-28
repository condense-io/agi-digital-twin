import * as THREE from 'three';
import type { CarPose } from '@/core/contracts';
import { DRIVER_EYE, SENSOR_ANCHORS, VEHICLE, WHEEL_CENTERS } from '@/core/vehicleSpec';
import { TOKENS } from '@/ui/tokens';
import { BatchBuilder, rigidSkinning } from './batch';
import { buildBodyGeometries, yTop } from './bodyGeometry';
import {
  buildBattery,
  buildLampBank,
  buildPods,
  buildSuspension,
  expandedPods,
  lampMaterials,
  poseSuspension,
  spinMarkPieces,
  standardPods,
  type LampMats,
  type LampPiece,
  type SuspensionCorner,
  type SuspensionSpec,
} from './equipment';
import { beamPool, ghostMarkMaterial, ghostShellMaterial, type BeamPool } from './materials';
import type { CarCabin, CarHardpoints, CarRig, CarVariant, Vec3 } from './types';

export type { CarRig, CarVariant, CarModelId, CarHardpoints, CarCabin, Vec3 } from './types';

/**
 * Procedural "Q1" cyber car rig (brandless). Built imperatively so per-frame posing never touches React.
 * Hierarchy (car-local: +Z fwd, +X left, +Y up):
 *   root (x,z,yaw,hover)
 *   ├─ body (heave/pitch/roll): merged shell, glass, trim, interior, lamps, battery, pods; eye_driver, screen_cluster
 *   ├─ carrier[FL,FR,RL,RR] (wheelLift) ─ steer[i] (front only) ─ spin[i] (wheel)   + caliper on steer
 *   ├─ spring[i], arm[i] (posed from body & carrier each frame)
 *   └─ beam (ground light pool)
 * Static parts are merged per material; parts that move (wheels, steering wheel, springs) join the same
 * draws through rigid skinning (see batch.ts). Physical ≈ 15 draws, ghost ≈ 5.
 */

/** Per-rig state applyPose needs beyond the public handles (q1 and GLB rigs both provide it). */
export interface RigInternals {
  _lamps: LampMats | null;
  _susp: SuspensionCorner[];
  _beam: BeamPool | null;
}

const R = VEHICLE.wheelRadius;
const TAU = Math.PI * 2;

export const Q1_HARDPOINTS: CarHardpoints = {
  wheelCenters: WHEEL_CENTERS.map((c) => [c[0], c[1], c[2]]) as CarHardpoints['wheelCenters'],
  track: VEHICLE.track,
  wheelbase: VEHICLE.wheelbase,
  wheelRadius: VEHICLE.wheelRadius,
};

/** Driver view point: the head, a little behind/above the nominal eye so the rim sits low in the view. */
const Q1_EYE: Vec3 = [DRIVER_EYE[0], DRIVER_EYE[1] + 0.07, DRIVER_EYE[2] - 0.11];
const Q1_CLUSTER: Vec3 = [-0.37, 1.1, 0.6];
const STEER_TILT = -0.42;

/** Windshield centre on the lofted glass (z mid-band) and its outward normal from the roof-line slope. */
function q1Windshield(): { c: Vec3; n: Vec3 } {
  const z = 0.73;
  const h = 0.02;
  const dy = (yTop(z + h) - yTop(z - h)) / (2 * h);
  const n = new THREE.Vector3(0, 1, -dy).normalize();
  return { c: [0, yTop(z), z], n: [n.x, n.y, n.z] };
}

function tyreGeometry(r: number, w: number): THREE.LatheGeometry {
  const ri = r * 0.64;
  const c = 0.045;
  const pts = [
    new THREE.Vector2(ri, -w / 2),
    new THREE.Vector2(r - c, -w / 2),
    new THREE.Vector2(r - c * 0.3, -w / 2 + c * 0.3),
    new THREE.Vector2(r, -w / 2 + c),
    new THREE.Vector2(r, w / 2 - c),
    new THREE.Vector2(r - c * 0.3, w / 2 - c * 0.3),
    new THREE.Vector2(r - c, w / 2),
    new THREE.Vector2(ri, w / 2),
  ];
  const g = new THREE.LatheGeometry(pts, 56);
  g.rotateZ(Math.PI / 2);
  return g;
}

/**
 * q1 coil-overs: vertical struts 0.2 m inboard of the hub, A-arm from the floor rail to the hub, and a
 * ride-height sensor link from its housing on the body (the rh.* anchor) down to the arm, ahead of the strut.
 */
function q1Suspension(): SuspensionSpec[] {
  const ids = ['rh.fl', 'rh.fr', 'rh.rl', 'rh.rr'];
  return WHEEL_CENTERS.map(([cx, , cz], i) => {
    const side = cx > 0 ? 1 : -1;
    const sx = cx - side * 0.2;
    const h = SENSOR_ANCHORS[ids[i]!];
    return {
      bottom: [sx, R + 0.08, cz],
      top: [sx, R + 0.44, cz],
      armInner: [side * 0.3, R - 0.06, cz],
      armOuter: [cx - side * 0.1, R - 0.06, cz],
      armSpread: 0.14,
      coilRadius: 0.062,
      linkTop: h ? [h[0], h[1] - 0.02, h[2]] : undefined,
      linkBottom: h ? [h[0] + side * 0.07, R - 0.045, h[2]] : undefined,
    };
  });
}

export function buildCarRig(variant: CarVariant = 'physical'): CarRig {
  const ghost = variant === 'ghost';
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => {
    owned.push(x);
    return x;
  };

  // ---------- materials ----------
  const paint = own(
    ghost
      ? ghostShellMaterial()
      : new THREE.MeshPhysicalMaterial({
          color: '#0d1932',
          metalness: 0.55,
          roughness: 0.34,
          clearcoat: 1,
          clearcoatRoughness: 0.05,
          transparent: true,
          opacity: 1,
          envMapIntensity: 1.25,
        }),
  );
  paint.name ||= 'paint';
  const glass = ghost
    ? paint
    : own(
        new THREE.MeshPhysicalMaterial({
          color: '#050b16',
          metalness: 0.1,
          roughness: 0.03,
          clearcoat: 1,
          clearcoatRoughness: 0.02,
          transparent: true,
          opacity: 0.72,
          envMapIntensity: 1.5,
          depthWrite: false,
        }),
      );
  glass.name ||= 'glass';
  const trim = ghost ? paint : own(new THREE.MeshStandardMaterial({ color: '#0a0e16', roughness: 0.62, metalness: 0.15, transparent: true, opacity: 1 }));
  trim.name ||= 'trim';
  const edge = own(
    new THREE.LineBasicMaterial({
      color: ghost ? TOKENS.twin : TOKENS.accent,
      transparent: true,
      opacity: ghost ? 0.75 : 0.42,
      toneMapped: false,
      depthWrite: false,
    }),
  );
  const tyreMat = ghost ? paint : own(new THREE.MeshStandardMaterial({ color: '#12161e', roughness: 0.82, metalness: 0, name: 'tyre' }));
  const rimMat = own(new THREE.MeshStandardMaterial({ color: '#b4c2d6', roughness: 0.3, metalness: 0.75, envMapIntensity: 1.4, name: 'rim' }));
  const discMat = own(new THREE.MeshStandardMaterial({ color: '#56657C', roughness: 0.45, metalness: 0.9, name: 'disc' }));
  const accentMat = own(
    new THREE.MeshStandardMaterial({
      color: '#0d2a36',
      emissive: new THREE.Color(TOKENS.twin),
      emissiveIntensity: 0.32,
      roughness: 0.4,
      toneMapped: false,
      name: 'accent',
    }),
  );
  const caliperMat = own(
    new THREE.MeshStandardMaterial({
      color: '#1c2a42',
      emissive: new THREE.Color(TOKENS.twin),
      emissiveIntensity: 0.12,
      roughness: 0.4,
      metalness: 0.6,
      name: 'caliper',
    }),
  );
  const chassisMat = own(new THREE.MeshStandardMaterial({ color: '#1B2A44', roughness: 0.6, metalness: 0.6, name: 'chassis' }));
  const interiorMat = own(new THREE.MeshStandardMaterial({ color: '#111C30', roughness: 0.8, metalness: 0.1, name: 'interior' }));
  const wheelRimMat = ghost ? paint : interiorMat;
  const marks = ghost ? own(ghostMarkMaterial()) : null;
  for (const m of [paint, glass, trim, tyreMat, rimMat, discMat, accentMat, caliperMat, chassisMat, interiorMat, marks]) if (m) rigidSkinning(m);

  // ---------- hierarchy ----------
  const root = new THREE.Group();
  root.name = 'CarRoot';
  const body = new THREE.Group();
  body.name = 'BodyPivot';
  root.add(body);
  const builder = new BatchBuilder(root);
  builder.registerBone(body);

  // ---------- shell: lofted body (paint · glass · trim) ----------
  const shell = buildBodyGeometries();
  const edgeGeos = [new THREE.EdgesGeometry(shell.paint, 30), new THREE.EdgesGeometry(shell.glass, 30)];
  const shellParts = new Set<THREE.Mesh>();
  const shellMesh = (g: THREE.BufferGeometry, m: THREE.Material, order: number) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = order;
    body.add(mesh);
    shellParts.add(mesh);
    return mesh;
  };
  shellMesh(shell.paint, paint, 1);
  shellMesh(shell.trim, trim, 1);
  shellMesh(shell.glass, glass, 3);
  {
    // shell + glass edges in one draw
    const n = edgeGeos.reduce((a, g) => a + g.getAttribute('position').count, 0);
    const pos = new Float32Array(n * 3);
    let o = 0;
    for (const g of edgeGeos) {
      pos.set(g.getAttribute('position').array as Float32Array, o);
      o += g.getAttribute('position').count * 3;
      g.dispose();
    }
    const eg = own(new THREE.BufferGeometry());
    eg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const lines = new THREE.LineSegments(eg, edge);
    lines.name = 'shell_edges';
    lines.renderOrder = 2;
    lines.raycast = () => {};
    body.add(lines);
  }
  if (!ghost) {
    for (const sx of [1, -1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 1.28), trim);
      rail.position.set(sx * 0.56, yTop(-0.5) - 0.01, -0.5);
      body.add(rail);
    }
  }

  // ---------- cabin: steering wheel (functional), blueprint interior ----------
  const steeringPivot = new THREE.Group();
  steeringPivot.name = 'steering_column';
  steeringPivot.position.set(VEHICLE.rightHandDrive ? -0.37 : 0.37, 0.98, 0.46);
  steeringPivot.rotation.x = STEER_TILT;
  body.add(steeringPivot);
  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'steering_wheel';
  steeringPivot.add(steeringWheel);
  builder.registerBone(steeringWheel);
  const steerParts: THREE.Mesh[] = [];
  {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.012, 10, 56), wheelRimMat);
    steeringWheel.add(rim);
    steerParts.push(rim);
    for (let i = 0; i < 3; i++) {
      const a = (i * TAU) / 3 + Math.PI;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.165, 0.008), wheelRimMat);
      spoke.rotation.z = a;
      spoke.position.set(Math.sin(-a) * 0.085, Math.cos(a) * -0.085, 0);
      steeringWheel.add(spoke);
      steerParts.push(spoke);
    }
    // the only accent on the wheel: a short stripe on the rim at 12 o'clock, so the angle reads from the seat
    const arc = 0.075;
    const stripe = new THREE.TorusGeometry(0.18, 0.0125, 10, 4, arc);
    stripe.rotateZ(Math.PI / 2 - arc / 2);
    const marker = new THREE.Mesh(stripe, ghost ? marks! : accentMat);
    steeringWheel.add(marker);
    steerParts.push(marker);
  }
  const eye = new THREE.Object3D();
  eye.name = 'eye_driver';
  eye.position.set(...Q1_EYE);
  body.add(eye);
  const clusterMount = new THREE.Object3D();
  clusterMount.name = 'screen_cluster';
  clusterMount.position.set(...Q1_CLUSTER);
  clusterMount.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(...Q1_EYE), clusterMount.position, new THREE.Vector3(0, 1, 0)));
  body.add(clusterMount);
  const ws = q1Windshield();
  const cabin: CarCabin = { eye: Q1_EYE, windshieldCenter: ws.c, windshieldNormal: ws.n, clusterMount };

  if (!ghost) {
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, parent: THREE.Object3D = body) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), interiorMat);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    box(1.5, 0.16, 0.34, 0, 0.94, 0.72);
    for (const x of [0.37, -0.37]) {
      const base = box(0.5, 0.12, 0.52, x, 0.5, -0.08);
      const back = box(0.5, 0.62, 0.1, 0, 0.32, -0.27, base);
      back.rotation.x = 0.18;
    }
    box(1.34, 0.12, 0.5, 0, 0.52, -0.92);
  }

  // ---------- anchors (q1 defaults) ----------
  const anchors: Record<string, Vec3> = {};
  for (const [k, v] of Object.entries(SENSOR_ANCHORS)) anchors[k] = [v[0], v[1], v[2]];
  if (anchors.imu) {
    anchors['imu.ay'] = [...anchors.imu];
    anchors['imu.gz'] = [...anchors.imu];
  }

  // ---------- skateboard, lamps, pods (physical) ----------
  let modules: THREE.Mesh[] = [];
  let sensorPods: Record<string, THREE.Object3D> = {};
  let lampMats: LampMats | null = null;
  let beam: BeamPool | null = null;
  if (!ghost) {
    const battery = buildBattery(
      builder,
      body,
      {
        size: [0.56, 0.11, 0.44],
        xs: [-0.31, 0.31],
        zs: [0.55, 0.05, -0.45, -0.95],
        y: 0.27,
        // the liquid cooling plate under the modules (the coolant loop's inlet thermistor sits on it)
        tray: { size: [1.24, 0.014, 2.0], at: [0, 0.206, -0.2] },
      },
      edge,
      chassisMat,
    );
    modules = battery.proxies;
    owned.push(battery.material, ...battery.proxies.map((p) => p.material as THREE.Material), battery.edges.geometry);
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.38, 24), chassisMat);
    motor.rotation.z = Math.PI / 2;
    motor.position.set(0, 0.42, VEHICLE.wheelbase / 2);
    body.add(motor);
    const inverter = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.24), chassisMat);
    inverter.position.set(0.25, 0.62, 1.45);
    body.add(inverter);
    // battery coolant loop: feed and return pipes from the pump / flow meter ahead of the pack to the plate
    for (const x of [-0.32, -0.08]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.26, 8), chassisMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(x, 0.235, 0.9);
      body.add(pipe);
    }
    // the 12 V battery under the bonnet (its terminal sensor is the lv.batt pod on top)
    const lv = SENSOR_ANCHORS['lv.batt'];
    if (lv) {
      const box12 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.17, 0.18), chassisMat);
      box12.position.set(lv[0], lv[1] - 0.1, lv[2]);
      body.add(box12);
    }
    // pedal box (right-hand drive): accelerator and brake pedals with their arms, in the driver's footwell
    const pedal = (at: Vec3 | undefined, w: number, h: number, armLen: number) => {
      if (!at) return;
      const pad = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.014), interiorMat);
      pad.position.set(at[0], at[1] - 0.06, at[2] - 0.03);
      pad.rotation.x = -0.35;
      body.add(pad);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.016, armLen, 0.016), interiorMat);
      arm.position.set(at[0], at[1] + armLen / 2 - 0.03, at[2] + 0.01);
      body.add(arm);
    };
    pedal(SENSOR_ANCHORS['pedal.acc'], 0.055, 0.15, 0.12);
    pedal(SENSOR_ANCHORS['pedal.brk'], 0.09, 0.075, 0.16);

    lampMats = lampMaterials();
    owned.push(...Object.values(lampMats));
    const ZF = VEHICLE.length / 2 + 0.004;
    const ZR = -VEHICLE.length / 2 - 0.004;
    // lamp lenses are single-sided panels facing out of the body: no glow from behind or from the cabin
    const pieces: LampPiece[] = [];
    const lamp = (group: LampPiece['group'], w: number, h: number, x: number, y: number, z: number) =>
      pieces.push({
        group,
        geometry: new THREE.PlaneGeometry(w, h),
        matrix: new THREE.Matrix4().makeRotationY(z < 0 ? Math.PI : 0).setPosition(x, y, z),
      });
    lamp('drl', 1.18, 0.024, 0, 0.765, ZF);
    lamp('low_L', 0.26, 0.05, 0.44, 0.7, ZF);
    lamp('low_R', 0.26, 0.05, -0.44, 0.7, ZF);
    lamp('ind_FL', 0.07, 0.05, 0.6, 0.7, ZF + 0.001);
    lamp('ind_FR', 0.07, 0.05, -0.6, 0.7, ZF + 0.001);
    lamp('tail', 1.22, 0.022, 0, 0.905, ZR);
    lamp('brake_L', 0.24, 0.055, 0.5, 0.855, ZR);
    lamp('brake_R', 0.24, 0.055, -0.5, 0.855, ZR);
    lamp('reverse_L', 0.13, 0.04, 0.3, 0.55, ZR);
    lamp('reverse_R', 0.13, 0.04, -0.3, 0.55, ZR);
    lamp('ind_RL', 0.08, 0.04, 0.66, 0.855, ZR - 0.001);
    lamp('ind_RR', 0.08, 0.04, -0.66, 0.855, ZR - 0.001);
    const bank = buildLampBank(builder, body, pieces, lampMats, { combined: false });
    rigidSkinning(bank.material);
    owned.push(bank.material);

    const columnAxis = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(1, 0, 0), STEER_TILT);
    sensorPods = buildPods(
      builder,
      body,
      [
        ...standardPods(anchors, { radarZ: VEHICLE.length / 2 + 0.01, ussZ: -VEHICLE.length / 2 - 0.006, ussWidth: 0.9, columnAxis }),
        ...expandedPods(anchors),
      ],
      accentMat,
    );
    for (const p of Object.values(sensorPods)) owned.push((p as THREE.Mesh).material as THREE.Material);

    beam = beamPool({ z0: VEHICLE.length / 2 + 0.05, lampX: 0.44 });
    root.add(beam.mesh);
    owned.push(beam);
  }

  // ---------- wheels, brakes ----------
  const carriers: THREE.Group[] = [];
  const steerPivots: THREE.Group[] = [];
  const spinPivots: THREE.Group[] = [];
  const tyreGeo = tyreGeometry(R, VEHICLE.tyreWidth);
  const barrelGeo = new THREE.CylinderGeometry(R * 0.63, R * 0.63, VEHICLE.tyreWidth * 0.82, 36, 1, true);
  barrelGeo.rotateZ(Math.PI / 2);
  const faceGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.05, 20);
  faceGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.03, R * 0.6, 0.045);
  const discGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.024, 36);
  discGeo.rotateZ(Math.PI / 2);
  const caliperGeo = new THREE.BoxGeometry(0.06, 0.12, 0.1);
  const valveGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.035, 8);
  const names = ['FL', 'FR', 'RL', 'RR'] as const;
  const wheelParts: THREE.Mesh[] = [];
  WHEEL_CENTERS.forEach(([cx, cy, cz], i) => {
    const side = cx > 0 ? 1 : -1;
    const front = cz > 0;
    const carrier = new THREE.Group();
    carrier.name = `WheelCarrier_${names[i]}`;
    carrier.position.set(cx, cy, cz);
    root.add(carrier);
    const steer = new THREE.Group();
    steer.name = `WheelSteer_${names[i]}`;
    carrier.add(steer);
    const spin = new THREE.Group();
    spin.name = `wheel_${names[i]}`;
    steer.add(spin);
    builder.registerBone(steer);
    builder.registerBone(spin);
    const part = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0, rx = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.x = rx;
      parent.add(m);
      wheelParts.push(m);
      return m;
    };
    part(tyreGeo, tyreMat, spin);
    if (ghost) {
      for (const p of spinMarkPieces(R, VEHICLE.tyreWidth / 2 + 0.006, side)) {
        spin.updateWorldMatrix(true, false);
        builder.addGeometry(p.geometry, new THREE.Matrix4().multiplyMatrices(spin.matrixWorld, p.matrix), spin, marks!, 'main', {}, { raycast: false, renderOrder: 4 });
      }
    } else {
      part(barrelGeo, rimMat, spin);
      part(faceGeo, rimMat, spin, side * 0.07);
      for (let k = 0; k < 5; k++) {
        const a = (k * TAU) / 5;
        part(spokeGeo, rimMat, spin, side * 0.08, Math.cos(a) * R * 0.32, Math.sin(a) * R * 0.32, a);
      }
      part(valveGeo, accentMat, spin, side * 0.09, R * 0.6, 0); // asymmetric: spin direction is legible
      part(discGeo, discMat, spin, -side * 0.045);
      part(caliperGeo, caliperMat, steer, -side * 0.045, 0.1, front ? -0.11 : 0.11);
    }
    carriers.push(carrier);
    steerPivots.push(steer);
    spinPivots.push(spin);
  });
  for (const g of [tyreGeo, barrelGeo, faceGeo, spokeGeo, discGeo, caliperGeo, valveGeo]) g.userData.keep = true;
  owned.push(tyreGeo, barrelGeo, faceGeo, spokeGeo, discGeo, caliperGeo, valveGeo);

  // ---------- suspension (physical) ----------
  const susp = ghost ? [] : buildSuspension(builder, root, q1Suspension(), { coil: accentMat, chassis: chassisMat });

  // ---------- batch everything authored above ----------
  // ghost islands: the steering wheel stays switchable on its own (cabin view keeps it), and the shell
  // stays a plain body mesh so it remains pickable (click → cabin)
  const steerSet = new Set(steerParts);
  const authored: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.proxy && m.name !== 'beam') authored.push(m);
  });
  for (const m of authored) builder.addMesh(m, !ghost ? 'main' : steerSet.has(m) ? 'steer' : shellParts.has(m) ? 'shell' : 'main');
  const batches = builder.build(() => body, { pad: 0.4 });
  owned.push(builder);
  const greenhouse = (ghost ? batches.find((b) => b.name.startsWith('batch_shell')) : batches.find((b) => b.material === glass)) ?? batches[0]!;
  greenhouse.name = 'glass_windshield';

  const rig: CarRig & RigInternals = {
    model: 'q1',
    variant,
    root,
    body,
    carriers,
    steerPivots,
    spinPivots,
    steeringWheel,
    greenhouse,
    modules,
    sensorPods,
    hardpoints: Q1_HARDPOINTS,
    anchors,
    cabin,
    _lamps: lampMats,
    _susp: susp,
    _beam: beam,
    setXray(v: number) {
      if (ghost) return;
      const p = paint as THREE.MeshPhysicalMaterial;
      const o = 1 - Math.min(1, Math.max(0, v)) * 0.82;
      p.opacity = o;
      p.depthWrite = o > 0.95;
      const tr = trim as THREE.MeshStandardMaterial;
      tr.opacity = o;
      tr.depthWrite = o > 0.95;
      (glass as THREE.MeshPhysicalMaterial).opacity = 0.72 * (0.3 + 0.7 * o);
      edge.opacity = 0.42 + v * 0.35;
    },
    dispose() {
      for (const d of owned) d.dispose();
    },
  };
  return rig;
}

/** Pose the rig. `t` is simulation time (s) — blink phases derive from it so scrubbing is exact. */
export function applyPose(rig: CarRig, pose: CarPose, t: number): void {
  const r = rig as CarRig & Partial<RigInternals>;
  rig.root.position.set(pose.x, pose.hover, pose.z);
  rig.root.rotation.set(0, pose.yaw, 0);
  rig.body.position.y = pose.heave;
  rig.body.rotation.set(pose.pitch, 0, pose.roll, 'YXZ');

  const hp = rig.hardpoints ?? Q1_HARDPOINTS;
  // Ackermann split of the mean front road-wheel angle, on this model's own wheelbase and track
  const L = hp.wheelbase;
  const tw = hp.track;
  let dl = pose.steer;
  let dr = pose.steer;
  if (Math.abs(pose.steer) > 1e-4) {
    const Rt = L / Math.tan(pose.steer); // + = left turn centre on the left
    dl = Math.atan(L / (Rt - tw / 2));
    dr = Math.atan(L / (Rt + tw / 2));
  }
  // the sim integrates ω for its own tyre radius; scale so this model's tyre surface speed matches
  const k = VEHICLE.wheelRadius / hp.wheelRadius;
  for (let i = 0; i < 4; i++) {
    rig.carriers[i]!.position.y = hp.wheelCenters[i]![1] + pose.wheelLift[i]!;
    rig.spinPivots[i]!.rotation.x = (pose.wheelSpin[i]! * k) % TAU;
  }
  rig.steerPivots[0]!.rotation.y = dl;
  rig.steerPivots[1]!.rotation.y = dr;
  rig.steeringWheel.rotation.z = -pose.steeringWheel;

  const susp = r._susp;
  if (susp && susp.length) {
    rig.body.updateMatrix();
    for (let i = 0; i < susp.length; i++) poseSuspension(susp[i]!, rig.body.matrix, pose.wheelLift[i] ?? 0);
  }

  const lp = pose.lamps;
  // the light pool lies on the road: hover above the lane is at most the cyber float height
  r._beam?.set(lp.high ? 1.45 : lp.low ? 1 : 0, -Math.min(Math.max(pose.hover, 0), VEHICLE.hover));
  const L2 = r._lamps;
  if (!L2) return;
  const blink = Math.floor(t * 3) % 2 === 0; // 1.5 Hz, 50 % duty, phase from sim time
  const set = (m: THREE.MeshStandardMaterial, v: number) => {
    m.emissiveIntensity = v;
  };
  set(L2.low, lp.high ? 4 : lp.low ? 3 : 0.04);
  set(L2.drl, lp.drl ? (lp.low ? 1.2 : 2.4) : 0.05);
  set(L2.tail, lp.low || lp.drl ? 0.9 : 0.05);
  const bL = lp.brakeL ?? lp.brake;
  const bR = lp.brakeR ?? lp.brake;
  set(L2.brakeL, bL ? 7.5 : lp.low ? 0.9 : 0.06);
  set(L2.brakeR, bR ? 7.5 : lp.low ? 0.9 : 0.06);
  set(L2.reverse, lp.reverse ? 3.6 : 0.03);
  const left = (lp.indicatorL || lp.hazard) && blink;
  const right = (lp.indicatorR || lp.hazard) && blink;
  set(L2.indFL, left ? 4 : 0.05);
  set(L2.indRL, left ? 4 : 0.05);
  set(L2.indFR, right ? 4 : 0.05);
  set(L2.indRR, right ? 4 : 0.05);
}
