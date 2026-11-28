import * as THREE from 'three';
import { SENSOR_ANCHORS, VEHICLE } from '@/core/vehicleSpec';
import { TOKENS } from '@/ui/tokens';
import { BatchBuilder, rigidSkinning } from './batch';
import type { RigInternals } from './buildCarRig';
import {
  buildBattery,
  buildLampBank,
  buildPods,
  buildSuspension,
  expandedPods,
  lampMaterials,
  spinMarkPieces,
  standardPods,
  type LampGroup,
  type LampPiece,
  type SuspensionSpec,
} from './equipment';
import { beamPool, ghostMarkMaterial, ghostShellMaterial, paintRim } from './materials';
import type { CarCabin, CarHardpoints, CarRig, CarVariant, Vec3 } from './types';

/**
 * GLB vehicle rig ("concept"): maps a glTF scene + its manifest onto the CarRig contract.
 *
 *  - Rig space = the model's car space shifted so the origin sits at mid-wheelbase on the ground.
 *  - Everything is re-batched per restyled material (see batch.ts): body, doors, steering wheel, wheels
 *    and calipers share draws through rigid skinning, so the 112-draw source becomes ~17 (ghost: 4).
 *  - Equipment the model lacks (suspension, battery skateboard, sensor pods, front indicators, reverse
 *    lamps) is procedural, placed from the manifest's hints and anchors.
 * The source scene is only read, never modified (one parsed glTF can feed several rigs).
 */

type Corner = 'FL' | 'FR' | 'RL' | 'RR';
const CORNERS: readonly Corner[] = ['FL', 'FR', 'RL', 'RR'];

export interface ConceptManifest {
  id: string;
  file: string;
  attribution: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  dimensions: { wheelRadius: number; tyreWidth: number; length: number; wheelbase: number; trackFront: number };
  rig: {
    wheels: Record<Corner, { spinNode: string; hubNode: string; caliper: string; hubPosition: Vec3 }>;
    steeringWheel: { node: string };
  };
  nodeMap: Record<string, string | string[] | null>;
  lampMaterials: Record<string, string>;
  missingLampFallbackAnchors: Record<string, string>;
  anchors: Record<string, { parent: string; worldAtRest: Vec3 }>;
  suspensionHints: Record<Corner, { hub: Vec3; springBottom: Vec3; springTop: Vec3; lowerArmInnerFront: Vec3; lowerArmInnerRear: Vec3 }>;
}

type Slot = 'paint' | 'trim' | 'cabin' | 'accent' | 'chrome' | 'license' | 'tyreSide' | 'tyreTread' | 'disc' | 'caliper' | 'glass';

/** Trim-material parts that belong to the cabin (stay visible in x-ray); the rest is body structure. */
const CABIN_TRIM = new Set([
  'InteriorSeatsFrame1',
  'InteriorSeatsFrame2',
  'InteriorSteeringBase',
  'InteriorSteeringDashColumn',
  'InteriorRearHatch',
  'InteriorSteeringWheel04',
  'InteriorSteeringCylinderMesh',
]);
/** Cabin side panels that would hide the battery and cabin from the side in x-ray: they fade with the shell. */
const XRAY_FADE = new Set(['InteriorMid', 'InteriorRearPanels']);
/** Placeholder or badge-like parts that are not rendered (the procedural chassis replaces the axle bar). */
const SKIP = new Set(['Axles', 'Engine', 'InteriorSteeringEmblem']);
/** What the ghost keeps: the outer skin and the wheels (no interior, no wipers / gaskets). */
const GHOST_MATS = new Set(['Paint 1 Carmine', 'Paint 2 Carmine', 'Glass', 'Mirror', 'Tireside', 'Tiretread', 'Rim2', 'Headlight L', 'Headlight R', 'Brakelight L', 'Brakelight R']);

/** Restyle: original material name → vertex tint inside its merged slot (sRGB). */
const TINT: Record<string, string> = {
  'Paint 1 Carmine': '#0B1630',
  'Paint 2 Carmine': '#04070D',
  'Trim Dark': '#07090D',
  Mechanical: '#121822',
  'Interior 1': '#0E1524',
  'Interior 2': '#0A101C',
  Floormat: '#07090F',
  'Panel Sides': '#0C121E',
  Dashboard: '#0A0E17',
  Rim1: '#06080C',
  'Interior 3 Carmine': '#1C3A6A',
  Hardware: '#5D687B',
  Mirror: '#D5DEEB',
  Rim2: '#A9B7CC',
};

function slotOf(mat: string, node: string): Slot {
  switch (mat) {
    case 'Paint 1 Carmine':
    case 'Paint 2 Carmine':
      return 'paint';
    case 'Glass':
      return 'glass';
    case 'Trim Dark':
      return CABIN_TRIM.has(node) ? 'cabin' : 'trim';
    case 'Mechanical':
      return node.startsWith('Interior') ? 'cabin' : 'trim';
    case 'Interior 1':
    case 'Interior 2':
    case 'Floormat':
    case 'Panel Sides':
    case 'Dashboard':
    case 'Rim1':
      return 'cabin';
    case 'Interior 3 Carmine':
      return 'accent';
    case 'Hardware':
    case 'Mirror':
    case 'Rim2':
      return 'chrome';
    case 'License':
      return 'license';
    case 'Tireside':
      return 'tyreSide';
    case 'Tiretread':
      return 'tyreTread';
    case 'Disc':
      return 'disc';
    case 'Brake':
      return 'caliper';
    default:
      return 'trim';
  }
}

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

/** Name of the glTF node that owns a mesh (multi-primitive meshes are children named mesh_N). */
function nodeName(o: THREE.Object3D): string {
  let p: THREE.Object3D | null = o;
  while (p && /^mesh_\d+(_\d+)?$/.test(p.name)) p = p.parent;
  return p?.name ?? o.name;
}

function isUnder(o: THREE.Object3D, anc: THREE.Object3D | undefined | null): boolean {
  if (!anc) return false;
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === anc) return true;
  return false;
}

export function buildGltfRig(gltf: { scene: THREE.Object3D }, manifest: ConceptManifest, variant: CarVariant = 'physical'): CarRig {
  const ghost = variant === 'ghost';
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const byName = (n: string | null | undefined) => (n ? (scene.getObjectByName(n) ?? null) : null);
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => {
    owned.push(x);
    return x;
  };

  // ---------- rig space: origin at mid-wheelbase on the ground ----------
  const hubNodes = CORNERS.map((c) => byName(manifest.rig.wheels[c].hubNode));
  const hubs = CORNERS.map((c, i) => {
    const n = hubNodes[i];
    return n ? new THREE.Vector3().setFromMatrixPosition(n.matrixWorld) : new THREE.Vector3(...manifest.rig.wheels[c].hubPosition);
  });
  const mid = (hubs[0]!.z + hubs[1]!.z + hubs[2]!.z + hubs[3]!.z) / 4;
  const toRig = new THREE.Matrix4().makeTranslation(0, 0, -mid);
  const rigOf = (o: THREE.Object3D) => new THREE.Matrix4().multiplyMatrices(toRig, o.matrixWorld);
  const P = (v: Vec3): Vec3 => [v[0], v[1], v[2] - mid];
  const anchorAt = (name: string): Vec3 | undefined => {
    const n = byName(name);
    if (n) {
      const v = new THREE.Vector3().setFromMatrixPosition(rigOf(n));
      return [v.x, v.y, v.z];
    }
    const a = manifest.anchors[name];
    return a ? P(a.worldAtRest) : undefined;
  };
  const wheelCenters = hubs.map((h) => [h.x, h.y, h.z - mid]) as CarHardpoints['wheelCenters'];
  const R = manifest.dimensions.wheelRadius;
  const hardpoints: CarHardpoints = {
    wheelCenters,
    track: Math.abs(wheelCenters[0][0] - wheelCenters[1][0]),
    wheelbase: (wheelCenters[0][2] + wheelCenters[1][2]) / 2 - (wheelCenters[2][2] + wheelCenters[3][2]) / 2,
    wheelRadius: R,
  };

  // ---------- hierarchy ----------
  const root = new THREE.Group();
  root.name = 'CarRoot';
  const body = new THREE.Group();
  body.name = 'BodyPivot';
  root.add(body);
  const builder = new BatchBuilder(root);
  builder.registerBone(body);

  const doors: { node: THREE.Object3D; group: THREE.Group }[] = [];
  for (const key of ['door_FL', 'door_FR', 'door_RL', 'door_RR']) {
    const n = byName(manifest.nodeMap[key] as string | null);
    if (!n) continue;
    const g = new THREE.Group();
    g.name = key;
    rigOf(n).decompose(g.position, g.quaternion, g.scale);
    body.add(g);
    builder.registerBone(g);
    doors.push({ node: n, group: g });
  }

  // steering: the node's +Y is the column (pointing at the driver); the rig wants local Z along the
  // column pointing away from the driver, so applyPose's rotation.z = −angle turns it anticlockwise (left)
  const cyl = byName(manifest.rig.steeringWheel.node);
  const column = new THREE.Group();
  column.name = 'steering_column';
  if (cyl) rigOf(cyl).decompose(column.position, column.quaternion, column.scale);
  const columnAxis = Y.clone().applyQuaternion(column.quaternion); // towards the driver
  column.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2));
  column.scale.set(1, 1, 1);
  body.add(column);
  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'steering_wheel';
  column.add(steeringWheel);
  builder.registerBone(steeringWheel);

  const carriers: THREE.Group[] = [];
  const steerPivots: THREE.Group[] = [];
  const spinPivots: THREE.Group[] = [];
  const spinNodes: (THREE.Object3D | null)[] = [];
  CORNERS.forEach((c, i) => {
    const carrier = new THREE.Group();
    carrier.name = `WheelCarrier_${c}`;
    carrier.position.set(...wheelCenters[i]!);
    root.add(carrier);
    const steer = new THREE.Group();
    steer.name = `WheelSteer_${c}`;
    carrier.add(steer);
    const spin = new THREE.Group();
    spin.name = `wheel_${c}`;
    steer.add(spin);
    builder.registerBone(steer);
    builder.registerBone(spin);
    carriers.push(carrier);
    steerPivots.push(steer);
    spinPivots.push(spin);
    spinNodes.push(byName(manifest.rig.wheels[c].spinNode));
  });
  root.updateMatrixWorld(true);

  // ---------- source materials (textures are reused, not copied) ----------
  const srcMat = new Map<string, THREE.MeshStandardMaterial>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if ((o as THREE.Mesh).isMesh && m && !Array.isArray(m) && !srcMat.has(m.name)) srcMat.set(m.name, m);
  });
  const tex = (mat: string, key: 'map' | 'normalMap' | 'aoMap') => (srcMat.get(mat)?.[key] as THREE.Texture | null | undefined) ?? null;
  const aoSrc = tex('Interior 1', 'aoMap') ?? tex('Mechanical', 'aoMap');
  const ao = aoSrc ? own(aoSrc.clone()) : null;
  if (ao) ao.channel = 1; // the batches carry AO coordinates in uv1 (per part from uv or uv1)
  // GPU copies are freed on dispose (three re-uploads from the kept images if the glTF is reused)
  const textures = [tex('Paint 1 Carmine', 'normalMap'), tex('Tireside', 'normalMap'), tex('Tiretread', 'normalMap'), tex('Disc', 'map'), tex('Disc', 'normalMap'), tex('License', 'map'), aoSrc];
  if (!ghost) for (const t of textures) if (t) owned.push(t);

  // ---------- restyled materials ----------
  // large smooth panels: a broader Fresnel band than the q1 ghost so the silhouette reads without edges
  const shell = ghost ? own(ghostShellMaterial({ opacity: 0.15, power: 2.2 })) : null;
  const marks = ghost ? own(ghostMarkMaterial()) : null;
  const paint = own(
    new THREE.MeshPhysicalMaterial({
      name: 'paint',
      color: 0xffffff,
      vertexColors: true,
      metalness: 0.7,
      roughness: 0.28,
      clearcoat: 1,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.1,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
      normalMap: tex('Paint 1 Carmine', 'normalMap'),
      normalScale: new THREE.Vector2(0.2, 0.2),
    }),
  );
  paint.forceSinglePass = true;
  const rimBase = new THREE.Color(TOKENS.accent).multiplyScalar(0.42);
  const rim = paintRim(paint, rimBase, 1);
  const std = (p: THREE.MeshStandardMaterialParameters) => own(new THREE.MeshStandardMaterial(p));
  const mats: Record<Slot, THREE.MeshStandardMaterial> = {
    paint,
    trim: std({ name: 'trim', color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0.2, side: THREE.DoubleSide, transparent: true, opacity: 1, aoMap: ao, aoMapIntensity: 0.85 }),
    cabin: std({ name: 'cabin', color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0.08, side: THREE.DoubleSide, aoMap: ao, aoMapIntensity: 0.9 }),
    accent: std({ name: 'leather', color: 0xffffff, vertexColors: true, roughness: 0.5, metalness: 0.05, side: THREE.DoubleSide, aoMap: ao, aoMapIntensity: 0.9 }),
    chrome: std({ name: 'chrome', color: 0xffffff, vertexColors: true, roughness: 0.16, metalness: 1, envMapIntensity: 1.3, aoMap: ao, aoMapIntensity: 0.6 }),
    license: std({ name: 'license', map: tex('License', 'map'), roughness: 0.55, metalness: 0 }),
    tyreSide: std({ name: 'tyre_side', color: '#15181E', roughness: 0.78, metalness: 0, normalMap: tex('Tireside', 'normalMap'), aoMap: ao, aoMapIntensity: 0.85 }),
    tyreTread: std({ name: 'tyre_tread', color: '#111419', roughness: 0.86, metalness: 0, normalMap: tex('Tiretread', 'normalMap'), aoMap: ao, aoMapIntensity: 0.85 }),
    disc: std({ name: 'disc', color: 0xffffff, map: tex('Disc', 'map'), normalMap: tex('Disc', 'normalMap'), metalness: 1, roughness: 0.5, aoMap: ao, aoMapIntensity: 0.85 }),
    caliper: std({
      name: 'caliper',
      color: '#1E62C8',
      metalness: 0.35,
      roughness: 0.32,
      emissive: new THREE.Color(TOKENS.accent),
      emissiveIntensity: 0.16,
    }),
    glass: own(
      new THREE.MeshPhysicalMaterial({
        name: 'glass',
        color: '#050b16',
        metalness: 0.1,
        roughness: 0.1,
        clearcoat: 1,
        clearcoatRoughness: 0.12,
        transparent: true,
        opacity: 0.72,
        // the canopy is one large glossy sheet: keep studio highlights under the bloom threshold
        envMapIntensity: 0.6,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    ),
  };
  mats.trim.forceSinglePass = true;
  mats.glass.forceSinglePass = true;
  const equipAccent = std({
    name: 'accent',
    color: '#0d2a36',
    emissive: new THREE.Color(TOKENS.twin),
    emissiveIntensity: 0.32,
    roughness: 0.4,
    toneMapped: false,
  });
  const chassis = std({ name: 'chassis', color: '#1B2A44', roughness: 0.6, metalness: 0.6 });
  const edge = own(new THREE.LineBasicMaterial({ color: TOKENS.accent, transparent: true, opacity: 0.42, toneMapped: false, depthWrite: false }));
  for (const m of [...Object.values(mats), equipAccent, chassis, shell, marks]) if (m) rigidSkinning(m);

  // ---------- parts ----------
  const lampMats = ghost ? null : lampMaterials();
  if (lampMats) owned.push(...Object.values(lampMats));
  const lampGroupOf: Record<string, LampGroup> = {};
  for (const [rigName, matName] of Object.entries(manifest.lampMaterials)) lampGroupOf[matName] = rigName.replace(/^lamp_/, '') as LampGroup;
  const pieces: LampPiece[] = [];
  const lampBoxes = new Map<LampGroup, THREE.Box3>();
  let windshield: THREE.Mesh | null = null;
  let clusterMesh: THREE.Mesh | null = null;
  const paintBox = new THREE.Box3();
  /** the body's paint parts in rig space: probed for the bumper skins the parking sensors sit in */
  const paintParts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  const steeringWheelRest = new THREE.Matrix4().copy(steeringWheel.matrixWorld);
  const rimBox = new THREE.Box3(); // steering-wheel rim, in steering-wheel space
  const boxOf = (mesh: THREE.Mesh, m: THREE.Matrix4) => {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    return mesh.geometry.boundingBox!.clone().applyMatrix4(m);
  };

  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const node = nodeName(mesh);
    if (SKIP.has(node)) return;
    const matName = (mesh.material as THREE.Material).name;
    const m = rigOf(mesh);
    if (node === manifest.nodeMap.instrument_cluster) clusterMesh = mesh;
    if (node === manifest.nodeMap.glass_windshield) windshield = mesh;
    // which rigid part does it ride on?
    let bone: THREE.Object3D = body;
    const wi = hubNodes.findIndex((h) => isUnder(mesh, h));
    if (wi >= 0) bone = isUnder(mesh, spinNodes[wi]) ? spinPivots[wi]! : steerPivots[wi]!;
    else if (isUnder(mesh, cyl)) bone = steeringWheel;
    else {
      const d = doors.find((dd) => isUnder(mesh, dd.node));
      if (d) bone = d.group;
    }
    const lamp = lampGroupOf[matName];
    let slot = slotOf(matName, node);
    const onDoor = doors.some((d) => d.group === bone);
    if ((slot === 'cabin' || slot === 'accent') && (onDoor || XRAY_FADE.has(node))) slot = 'trim';
    // shared measurements (identical for both variants: anchors, pick hull, marker placement)
    if (lamp) {
      const b = boxOf(mesh, m);
      lampBoxes.set(lamp, lampBoxes.get(lamp)?.union(b) ?? b);
    } else if (slot === 'paint' && bone === body) {
      paintBox.union(boxOf(mesh, m));
      paintParts.push({ geometry: mesh.geometry, matrix: m });
    }
    if (bone === steeringWheel && /SteeringWheel0[12]$/.test(node)) {
      rimBox.union(boxOf(mesh, new THREE.Matrix4().copy(steeringWheelRest).invert().multiply(m)));
    }
    if (ghost) {
      if (bone === steeringWheel) builder.addGeometry(mesh.geometry, m, steeringWheel, shell!, 'steer', {}, { raycast: false });
      else if (GHOST_MATS.has(matName)) builder.addGeometry(mesh.geometry, m, bone, shell!, 'main', {}, { raycast: false });
      return;
    }
    if (lamp) {
      pieces.push({ group: lamp, geometry: mesh.geometry, matrix: m });
      return;
    }
    const src = mesh.material as THREE.MeshStandardMaterial;
    const aoChannel = (src.aoMap?.channel ?? 0) === 1 ? 1 : 0;
    builder.addGeometry(mesh.geometry, m, bone, mats[slot], 'main', {}, {
      color: TINT[matName],
      aoChannel,
      raycast: false,
      renderOrder: slot === 'glass' ? 3 : slot === 'paint' || slot === 'trim' ? 1 : 0,
    });
  });
  // source geometries belong to the cached glTF: never dispose them from a rig
  scene.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (g) g.userData.keep = true;
  });

  // steering wheel 12 o'clock marker, on the rim (the column pivot sits well in front of the rim plane)
  {
    const rb = rimBox.isEmpty() ? new THREE.Box3(new THREE.Vector3(-0.155, -0.15, -0.27), new THREE.Vector3(0.155, 0.16, -0.23)) : rimBox;
    const c = rb.getCenter(new THREE.Vector3());
    const g = new THREE.BoxGeometry(0.012, 0.022, 0.03);
    g.translate(c.x, rb.max.y - 0.014, c.z);
    builder.addGeometry(g, steeringWheelRest, steeringWheel, ghost ? marks! : equipAccent, ghost ? 'steer' : 'main', {}, { raycast: false });
  }

  // ---------- anchors ----------
  const imu = anchorAt('anchor_imu') ?? [0, 0.4, 0];
  const wheelAnchor = (i: number, dx: number, dy: number, dz: number): Vec3 => {
    const c = wheelCenters[i]!;
    const side = c[0] > 0 ? 1 : -1;
    return [c[0] + side * dx, c[1] + dy, c[2] + dz];
  };
  const tail = (g: LampGroup): Vec3 | undefined => {
    const b = lampBoxes.get(g);
    if (!b) return undefined;
    const c = b.getCenter(new THREE.Vector3());
    return [c.x, c.y, c.z];
  };
  const front = paintBox.isEmpty() ? 2.3 : paintBox.max.z;
  const rear = paintBox.isEmpty() ? -2.0 : paintBox.min.z;
  const frontZ = (wheelCenters[0][2] + wheelCenters[1][2]) / 2;
  const rearZ = (wheelCenters[2][2] + wheelCenters[3][2]) / 2;
  // SAS: on the column just behind the wheel hub, below it (out of the driver's line of sight)
  const wheelUp = Y.clone().applyQuaternion(column.quaternion); // 12 o'clock direction of the wheel
  const sasAt = column.position.clone().addScaledVector(columnAxis, 0.1).addScaledVector(wheelUp, -0.12);
  const battery = { size: [0.52, 0.075, 0.4] as Vec3, xs: [-0.29, 0.29] as [number, number], zs: [0.78, 0.32, -0.14, -0.6], y: 0.135 };
  const mod5 = (battery.zs[2] ?? 0) as number;
  const anchors: Record<string, Vec3> = {
    imu,
    'imu.ay': [...imu],
    'imu.gz': [...imu],
    'ws.fl': wheelAnchor(0, -0.13, 0, 0),
    'ws.fr': wheelAnchor(1, -0.13, 0, 0),
    'ws.rl': wheelAnchor(2, -0.13, 0, 0),
    'ws.rr': wheelAnchor(3, -0.13, 0, 0),
    'tpms.fl': wheelAnchor(0, 0.15, 0.18, 0.17),
    'tpms.fr': wheelAnchor(1, 0.15, 0.18, 0.17),
    'tpms.rl': wheelAnchor(2, 0.15, 0.18, 0.17),
    'tpms.rr': wheelAnchor(3, 0.15, 0.18, 0.17),
    sas: [sasAt.x, sasAt.y, sasAt.z],
    brake: [0.32, 0.52, frontZ - 0.12],
    motor: [0, 0.37, rearZ],
    inverter: [0.24, 0.52, rearZ + 0.36],
    gnss: anchorAt('anchor_gnss_roof') ?? [0, 1.14, -0.45],
    'bms.pack': [0.36, battery.y + 0.06, (battery.zs[0] ?? 0.8) + 0.05],
    'bms.mod5': [battery.xs[0], battery.y + 0.045, mod5],
    'lamp.brake_l': tail('brake_L') ?? [0.47, 0.96, rear + 0.3],
    'lamp.brake_r': tail('brake_R') ?? [-0.47, 0.96, rear + 0.3],
    radar: anchorAt('anchor_radar_front') ?? [0, 0.4, front - 0.03],
    camera: anchorAt('anchor_cam_front') ?? [0, 1.09, 0.11],
    'uss.rear': (() => {
      const a = anchorAt('anchor_radar_rear');
      return a ? ([a[0], a[1], a[2]] as Vec3) : ([0, 0.22, rear + 0.04] as Vec3);
    })(),
  };
  // ---------- the expanded suite on this body (its manifest has no hints for it) ----------
  // Placed on the coupé's own parts: transducers in its bumper skins (found by probing the paint), ride-height
  // housings above each lower arm, the coolant loop ahead of its low pack, thermistors on its rear drive unit,
  // pedals on its centre driving position, the 12 V battery in the frunk.
  {
    const probe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const ray = new THREE.Raycaster();
    const from = new THREE.Vector3();
    const dir = new THREE.Vector3();
    /** The paint's outermost skin along ∓Z at (x, y), probed from ahead (+1) or behind (−1); fallback if none. */
    const skinZ = (x: number, y: number, side: 1 | -1, fallback: number): number => {
      ray.set(from.set(x, y, side * 10), dir.set(0, 0, -side));
      let best = Number.NaN;
      for (const p of paintParts) {
        probe.geometry = p.geometry;
        probe.matrixWorld.copy(p.matrix);
        const hit = ray.intersectObject(probe, false)[0];
        if (hit && (Number.isNaN(best) || side * hit.point.z > side * best)) best = hit.point.z;
      }
      return Number.isNaN(best) ? fallback : best;
    };
    const set = (id: string, v: Vec3) => {
      anchors[id] = v;
    };
    // parking sensors: 4 per bumper at the radars' heights, 0.39 m apart, on the skin
    const ussX = [0.6, 0.21, -0.21, -0.6];
    const yF = Math.max(0.3, (anchors.radar?.[1] ?? 0.4) - 0.02);
    const yR = Math.max(0.36, (anchors['uss.rear']?.[1] ?? 0.22) + 0.18);
    ussX.forEach((x, i) => {
      set(`uss.f${i + 1}`, [x, yF, skinZ(x, yF, 1, front)]);
      set(`uss.r${i + 1}`, [x, yR, skinZ(x, yR, -1, rear)]);
    });
    set('amb.temp', [0.42, Math.max(0.2, yF - 0.14), skinZ(0.42, Math.max(0.2, yF - 0.14), 1, front) - 0.01]);
    // ride-height housings: on the body above each lower arm, between the arm's pivots and the strut
    const hintsRh = manifest.suspensionHints;
    CORNERS.forEach((c, i) => {
      const wc = wheelCenters[i]!;
      const side = wc[0] > 0 ? 1 : -1;
      const armY = P(hintsRh[c].lowerArmInnerFront)[1];
      set(`rh.${c.toLowerCase()}`, [wc[0] - side * 0.36, armY + 0.13, wc[2] + (wc[2] > 0 ? -0.16 : 0.16)]);
    });
    // drive unit (rear axle): stator and power-stage thermistors on the motor and the inverter
    const mo = anchors.motor ?? [0, 0.37, rearZ];
    const inv = anchors.inverter ?? [0.24, 0.52, rearZ + 0.36];
    set('motor.temp', [mo[0] - 0.1, mo[1] + 0.12, mo[2] + 0.05]);
    set('inv.temp', [inv[0] + 0.06, inv[1] + 0.07, inv[2] - 0.04]);
    // battery: coolant pump + flow meter ahead of the front module row, inlet thermistor on the cooling plate,
    // cell-monitoring board and isolation monitor on the pack
    const zFrontRow = (battery.zs[0] ?? 0.78) + battery.size[2] / 2;
    const yPack = battery.y + battery.size[1] / 2;
    set('cool.pump', [-0.3, battery.y, zFrontRow + 0.1]);
    set('cool.flow', [-0.08, battery.y, zFrontRow + 0.1]);
    set('cool.tin', [0.29, battery.y - battery.size[1] / 2 - 0.003, zFrontRow + 0.03]);
    set('bms.vmin', [0.12, yPack + 0.02, battery.zs[0] ?? 0.78]);
    set('bms.vmax', [0.12, yPack + 0.02, battery.zs[0] ?? 0.78]);
    set('hv.iso', [-0.2, yPack + 0.02, (battery.zs[0] ?? 0.78) + 0.07]);
    // centre driving position (eye at z 0.32, see the cabin below): accelerator right of the centre line, brake
    // left of it, in the footwell ahead of the seat
    set('pedal.acc', [0.09, 0.3, 1.04]);
    set('pedal.brk', [-0.08, 0.34, 1.02]);
    // 12 V battery in the frunk, ahead of the front axle; stream health on the camera and the radar
    set('lv.batt', [0.42, 0.52, frontZ + 0.32]);
    if (anchors.camera) set('camera.fc', [...anchors.camera]);
    if (anchors.radar) set('radar.tgt', [...anchors.radar]);
    // anything newer than this list: the q1 position, scaled to this body
    const kx = Math.abs(wheelCenters[0][0] - wheelCenters[1][0]) / VEHICLE.track;
    const kz = (frontZ - rearZ) / VEHICLE.wheelbase;
    for (const [id, a] of Object.entries(SENSOR_ANCHORS)) if (!anchors[id]) anchors[id] = [a[0] * kx, a[1], (frontZ + rearZ) / 2 + a[2] * kz];
    (probe.material as THREE.Material).dispose();
  }

  // ---------- cabin ----------
  const clusterMount = new THREE.Object3D();
  clusterMount.name = 'screen_cluster';
  // centre driving position (the wheel and pedals are on the centre line): in front of the centre seat
  // back, ~0.13 m clear of the headliner and the pillar trim, looking over the wheel at the binnacle
  const eye: Vec3 = [0, 0.93, 0.32];
  placeCluster(clusterMount, clusterMesh, toRig, new THREE.Vector3(...eye));
  body.add(clusterMount);
  const eyeNode = new THREE.Object3D();
  eyeNode.name = 'eye_driver';
  eyeNode.position.set(...eye);
  body.add(eyeNode);
  const ws = windshieldFrame(windshield, toRig);
  const cabin: CarCabin = { eye, windshieldCenter: ws.c, windshieldNormal: ws.n, clusterMount };

  // ---------- equipment (physical) ----------
  let modules: THREE.Mesh[] = [];
  let sensorPods: Record<string, THREE.Object3D> = {};
  let beam: RigInternals['_beam'] = null;
  let susp: RigInternals['_susp'] = [];
  if (!ghost && lampMats) {
    // missing lamps: small emissive quads at the manifest anchors, facing out of the body
    const quad = (group: LampGroup, anchor: string, w: number, h: number, yaw: number, pitch: number, out: number) => {
      const a = anchorAt(anchor);
      if (!a) return;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      const pos = new THREE.Vector3(...a).addScaledVector(n, out);
      pieces.push({ group, geometry: new THREE.BoxGeometry(w, h, 0.006), matrix: new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1)) });
    };
    const fb = manifest.missingLampFallbackAnchors;
    quad('ind_FL', fb.lamp_ind_FL ?? 'anchor_lamp_ind_FL', 0.075, 0.022, 0.75, 0, 0.012);
    quad('ind_FR', fb.lamp_ind_FR ?? 'anchor_lamp_ind_FR', 0.075, 0.022, -0.75, 0, 0.012);
    quad('reverse_L', fb.lamp_reverse_L ?? 'anchor_lamp_reverse_L', 0.09, 0.022, Math.PI, -0.35, 0.012);
    quad('reverse_R', fb.lamp_reverse_R ?? 'anchor_lamp_reverse_R', 0.09, 0.022, Math.PI, -0.35, 0.012);
    const bank = buildLampBank(builder, body, pieces, lampMats, { combined: true });
    rigidSkinning(bank.material);
    owned.push(bank.material);

    const bat = buildBattery(
      builder,
      body,
      { ...battery, tray: { size: [1.16, 0.018, 1.95], at: [0, battery.y - battery.size[1] / 2 - 0.012, ((battery.zs[0] ?? 0) + (battery.zs[3] ?? 0)) / 2] } },
      edge,
      chassis,
    );
    modules = bat.proxies;
    owned.push(bat.material, ...bat.proxies.map((p) => p.material as THREE.Material), bat.edges.geometry);

    // e-motor on the rear axle and its inverter
    const motor = new THREE.CylinderGeometry(0.13, 0.13, 0.36, 24);
    motor.rotateZ(Math.PI / 2);
    builder.addGeometry(motor, new THREE.Matrix4().makeTranslation(...anchors.motor!), body, chassis);
    builder.addGeometry(new THREE.BoxGeometry(0.3, 0.1, 0.22), new THREE.Matrix4().makeTranslation(...anchors.inverter!), body, chassis);

    // the expanded suite's hardware: the coolant loop's pipes from the pump to the cooling plate, the 12 V
    // battery in the frunk, and the pedal box at the centre driving position (all into the chassis / trim batches)
    for (const id of ['cool.pump', 'cool.flow']) {
      const a = anchors[id];
      if (!a) continue;
      const pipe = new THREE.CylinderGeometry(0.014, 0.014, 0.24, 8);
      pipe.rotateX(Math.PI / 2);
      builder.addGeometry(pipe, new THREE.Matrix4().makeTranslation(a[0], a[1] - 0.025, a[2] - 0.14), body, chassis);
    }
    const lv = anchors['lv.batt'];
    if (lv) builder.addGeometry(new THREE.BoxGeometry(0.24, 0.17, 0.18), new THREE.Matrix4().makeTranslation(lv[0], lv[1] - 0.1, lv[2]), body, chassis);
    for (const [id, w, h, arm] of [
      ['pedal.acc', 0.055, 0.15, 0.12],
      ['pedal.brk', 0.09, 0.075, 0.16],
    ] as const) {
      const a = anchors[id];
      if (!a) continue;
      const pad = new THREE.BoxGeometry(w, h, 0.014);
      pad.rotateX(-0.35);
      builder.addGeometry(pad, new THREE.Matrix4().makeTranslation(a[0], a[1] - 0.06, a[2] - 0.03), body, chassis);
      builder.addGeometry(new THREE.BoxGeometry(0.016, arm, 0.016), new THREE.Matrix4().makeTranslation(a[0], a[1] + arm / 2 - 0.03, a[2] + 0.01), body, chassis);
    }

    sensorPods = buildPods(
      builder,
      body,
      [
        ...standardPods(anchors, {
          radarZ: (anchors.radar?.[2] ?? front) + 0.004,
          ussZ: (anchors['uss.rear']?.[2] ?? rear) - 0.004,
          ussWidth: 0.8,
          columnAxis: columnAxis.clone().negate(),
        }),
        ...expandedPods(anchors),
      ],
      equipAccent,
    );
    for (const p of Object.values(sensorPods)) owned.push((p as THREE.Mesh).material as THREE.Material);

    const hints = manifest.suspensionHints;
    const specs: SuspensionSpec[] = CORNERS.map((c, i) => {
      const h = hints[c];
      const wc = wheelCenters[i]!;
      const side = wc[0] > 0 ? 1 : -1;
      const inF = P(h.lowerArmInnerFront);
      const inR = P(h.lowerArmInnerRear);
      // the ride-height sensor's link: from its housing on the body down to the lower arm
      const rh = anchors[`rh.${c.toLowerCase()}`];
      return {
        bottom: P(h.springBottom),
        top: P(h.springTop),
        armInner: [(inF[0] + inR[0]) / 2, (inF[1] + inR[1]) / 2, (inF[2] + inR[2]) / 2],
        armOuter: [wc[0] - side * 0.13, inF[1], wc[2]],
        armSpread: Math.abs(inF[2] - inR[2]) / 2,
        coilRadius: 0.05,
        linkTop: rh ? [rh[0], rh[1] - 0.02, rh[2]] : undefined,
        linkBottom: rh ? [rh[0] + side * 0.07, inF[1] + 0.012, rh[2]] : undefined,
      };
    });
    susp = buildSuspension(builder, root, specs, { coil: equipAccent, chassis });

    const head = tail('low_L');
    beam = beamPool({ z0: front + 0.05, lampX: head ? Math.abs(head[0]) : 0.62 });
    root.add(beam.mesh);
    owned.push(beam);
  } else if (marks) {
    // ghost wheels: visible, asymmetric spin marks
    const tyreHalf = manifest.dimensions.tyreWidth / 2;
    spinPivots.forEach((spin, i) => {
      const side = wheelCenters[i]![0] > 0 ? 1 : -1;
      spin.updateWorldMatrix(true, false);
      for (const p of spinMarkPieces(R, tyreHalf + 0.012, side)) {
        builder.addGeometry(p.geometry, new THREE.Matrix4().multiplyMatrices(spin.matrixWorld, p.matrix), spin, marks, 'main', {}, { raycast: false, renderOrder: 4 });
      }
    });
  }

  // ---------- batches ----------
  const batches = builder.build((island) => (island === 'steer' ? steeringWheel : body), { pad: 0.45 });
  owned.push(builder);
  const greenhouse = (ghost ? batches.find((b) => b.material === shell && b.name.startsWith('batch_main')) : batches.find((b) => b.material === mats.glass)) ?? batches[0]!;
  greenhouse.name = 'glass_windshield';

  // cheap pick hull (merged batches skip per-triangle raycasts): lower body + cabin
  const pickMat = own(new THREE.MeshBasicMaterial({ visible: false }));
  const pb = paintBox.isEmpty() ? new THREE.Box3(new THREE.Vector3(-1.1, 0.1, -2), new THREE.Vector3(1.1, 1.15, 2.35)) : paintBox;
  const hull = (min: THREE.Vector3, max: THREE.Vector3) => {
    const size = new THREE.Vector3().subVectors(max, min);
    const g = own(new THREE.BoxGeometry(size.x, size.y, size.z));
    const m = new THREE.Mesh(g, pickMat);
    m.name = 'pick_hull';
    m.position.addVectors(min, max).multiplyScalar(0.5);
    body.add(m);
  };
  hull(new THREE.Vector3(pb.min.x + 0.04, pb.min.y + 0.05, pb.min.z + 0.05), new THREE.Vector3(pb.max.x - 0.04, 0.86, pb.max.z - 0.08));
  hull(new THREE.Vector3(-0.85, 0.86, -1.3), new THREE.Vector3(0.85, pb.max.y, 1.25));

  const rig: CarRig & RigInternals = {
    model: 'concept',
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
    hardpoints,
    anchors,
    cabin,
    _lamps: lampMats,
    _susp: susp,
    _beam: beam,
    setXray(v: number) {
      if (ghost) return;
      const k = Math.min(1, Math.max(0, v));
      const o = 1 - k * 0.84;
      for (const m of [paint, mats.trim]) {
        m.opacity = o;
        m.depthWrite = o > 0.95;
        m.forceSinglePass = o > 0.95;
      }
      mats.glass.opacity = 0.72 * (0.3 + 0.7 * o);
      rim.value.copy(rimBase).multiplyScalar(1 + 3 * k);
      edge.opacity = 0.42 + k * 0.35;
    },
    dispose() {
      for (const d of owned) d.dispose();
    },
  };
  return rig;
}

/** Area-weighted centre and outward (upward) normal of the windshield, rig space. */
function windshieldFrame(mesh: THREE.Mesh | null, toRig: THREE.Matrix4): { c: Vec3; n: Vec3 } {
  if (!mesh) return { c: [0, 0.98, 0.8], n: [0, 0.6, 0.8] };
  const m = new THREE.Matrix4().multiplyMatrices(toRig, mesh.matrixWorld);
  const pos = mesh.geometry.getAttribute('position');
  const idx = mesh.geometry.index;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const sumN = new THREE.Vector3();
  const sumC = new THREE.Vector3();
  let area = 0;
  const tri = idx ? idx.count / 3 : pos.count / 3;
  for (let t = 0; t < tri; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0).applyMatrix4(m);
    b.fromBufferAttribute(pos, i1).applyMatrix4(m);
    c.fromBufferAttribute(pos, i2).applyMatrix4(m);
    n.subVectors(b, a).cross(c.clone().sub(a));
    const ar = n.length() / 2;
    if (ar < 1e-9) continue;
    if (n.y < 0) n.negate(); // double-sided glass: count every face as outward (up)
    sumN.add(n);
    sumC.addScaledVector(a.add(b).add(c).multiplyScalar(1 / 3), ar);
    area += ar;
  }
  if (area <= 0) return { c: [0, 0.98, 0.8], n: [0, 0.6, 0.8] };
  sumC.multiplyScalar(1 / area);
  sumN.normalize();
  return { c: [sumC.x, sumC.y, sumC.z], n: [sumN.x, sumN.y, sumN.z] };
}

/**
 * Mount the cluster flush on the instrument binnacle's driver-facing face (area-weighted centre and
 * normal of the faces that look at the eye), scaled to fit inside it; fall back to facing the eye.
 */
function placeCluster(mount: THREE.Object3D, mesh: THREE.Mesh | null, toRig: THREE.Matrix4, eye: THREE.Vector3): void {
  const W = 0.34;
  const H = 0.1275;
  const c = new THREE.Vector3(0, 0.74, 1.18);
  const n = new THREE.Vector3();
  const pts: THREE.Vector3[] = [];
  if (mesh) {
    const m = new THREE.Matrix4().multiplyMatrices(toRig, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position');
    const idx = mesh.geometry.index;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const d = new THREE.Vector3();
    const fn = new THREE.Vector3();
    const sum = new THREE.Vector3();
    let area = 0;
    const tri = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < tri; t++) {
      a.fromBufferAttribute(pos, idx ? idx.getX(t * 3) : t * 3).applyMatrix4(m);
      b.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 1) : t * 3 + 1).applyMatrix4(m);
      d.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 2) : t * 3 + 2).applyMatrix4(m);
      fn.subVectors(b, a).cross(d.clone().sub(a));
      const ar = fn.length() / 2;
      if (ar < 1e-9) continue;
      fn.normalize();
      const cen = a.clone().add(b).add(d).multiplyScalar(1 / 3);
      if (fn.dot(eye.clone().sub(cen).normalize()) < 0.6) continue;
      sum.addScaledVector(cen, ar);
      n.addScaledVector(fn, ar);
      area += ar;
      pts.push(a.clone(), b.clone(), d.clone());
    }
    if (area > 0) c.copy(sum.multiplyScalar(1 / area));
  }
  if (n.lengthSq() < 1e-9) n.copy(eye).sub(c);
  n.normalize();
  const right = new THREE.Vector3().crossVectors(Y, n).normalize();
  const up = new THREE.Vector3().crossVectors(n, right).normalize();
  let scale = 1;
  if (pts.length) {
    let w = 0;
    let h = 0;
    for (const p of pts) {
      const q = p.clone().sub(c);
      w = Math.max(w, Math.abs(q.dot(right)));
      h = Math.max(h, Math.abs(q.dot(up)));
    }
    scale = Math.min(1, (2 * w * 0.92) / W, (2 * h * 0.92) / H);
  }
  mount.position.copy(c).addScaledVector(n, 0.004);
  mount.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, n));
  mount.scale.setScalar(scale);
}
