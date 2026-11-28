import * as THREE from 'three';
import { TOKENS } from '@/ui/tokens';
import { proxyHandle, type BatchBuilder } from './batch';
import { groupEmissive } from './materials';
import type { Vec3 } from './types';

/**
 * Procedural equipment shared by every model: lamp bank, battery skateboard, sensor pods, suspension,
 * ghost spin marks. Everything is fed into the rig's BatchBuilder, so it costs a handful of draws.
 */

const _c = new THREE.Color();
const Y = new THREE.Vector3(0, 1, 0);

// ───────────────────────── lamps ─────────────────────────

export const LAMP_GROUPS = [
  'low_L',
  'low_R',
  'drl',
  'tail',
  'brake_L',
  'brake_R',
  'reverse_L',
  'reverse_R',
  'ind_FL',
  'ind_FR',
  'ind_RL',
  'ind_RR',
] as const;
export type LampGroup = (typeof LAMP_GROUPS)[number];
const LAMP_INDEX = Object.fromEntries(LAMP_GROUPS.map((g, i) => [g, i])) as Record<LampGroup, number>;

/** Live lamp levels: applyPose writes emissiveIntensity; never rendered themselves. */
export interface LampMats {
  low: THREE.MeshStandardMaterial;
  drl: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  brakeL: THREE.MeshStandardMaterial;
  brakeR: THREE.MeshStandardMaterial;
  reverse: THREE.MeshStandardMaterial;
  indFL: THREE.MeshStandardMaterial;
  indFR: THREE.MeshStandardMaterial;
  indRL: THREE.MeshStandardMaterial;
  indRR: THREE.MeshStandardMaterial;
}

function lampMat(color: string, name: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: '#05070c',
    emissive: new THREE.Color(color),
    emissiveIntensity: 0,
    roughness: 0.3,
    metalness: 0,
    toneMapped: false,
  });
  m.name = name;
  return m;
}

export function lampMaterials(): LampMats {
  return {
    low: lampMat('#DDEBFF', 'lamp_low'),
    drl: lampMat('#E8F4FF', 'lamp_drl'),
    tail: lampMat('#FF2A3A', 'lamp_tail'),
    brakeL: lampMat('#FF2A3A', 'lamp_brake_L'),
    brakeR: lampMat('#FF2A3A', 'lamp_brake_R'),
    reverse: lampMat('#F4F8FF', 'lamp_reverse'),
    indFL: lampMat('#FFB020', 'lamp_ind_FL'),
    indFR: lampMat('#FFB020', 'lamp_ind_FR'),
    indRL: lampMat('#FFB020', 'lamp_ind_RL'),
    indRR: lampMat('#FFB020', 'lamp_ind_RR'),
  };
}

export interface LampPiece {
  group: LampGroup;
  geometry: THREE.BufferGeometry;
  /** geometry → body space (rest) */
  matrix: THREE.Matrix4;
}

/**
 * Every lamp in ONE draw: each piece carries its group id and the fragment shader picks that group's
 * emissive from a uniform array. A group's level is the max over its source lamps, read from the live
 * LampMats each frame. `combined` = one physical lamp per side does several jobs (head = low/high + DRL,
 * rear = tail + brake), as on the concept model. Named proxies `lamp_<group>` keep the per-lamp handles
 * (position, material, the DRL's scale.x sweep) that effects and hotspots use.
 */
export function buildLampBank(
  builder: BatchBuilder,
  body: THREE.Object3D,
  pieces: LampPiece[],
  mats: LampMats,
  opts: { combined: boolean; fallback?: Partial<Record<LampGroup, Vec3>> },
): { material: THREE.MeshStandardMaterial; proxies: Record<LampGroup, THREE.Mesh> } {
  const material = new THREE.MeshStandardMaterial({ color: '#05070c', roughness: 0.28, metalness: 0, toneMapped: false });
  material.name = 'lamps';
  const { glow, sweep } = groupEmissive(material, LAMP_GROUPS.length, 'lamps', LAMP_INDEX.drl);
  const src: Record<LampGroup, THREE.MeshStandardMaterial[]> = {
    low_L: opts.combined ? [mats.low, mats.drl] : [mats.low],
    low_R: opts.combined ? [mats.low, mats.drl] : [mats.low],
    drl: [mats.drl],
    tail: [mats.tail],
    brake_L: opts.combined ? [mats.brakeL, mats.tail] : [mats.brakeL],
    brake_R: opts.combined ? [mats.brakeR, mats.tail] : [mats.brakeR],
    reverse_L: [mats.reverse],
    reverse_R: [mats.reverse],
    ind_FL: [mats.indFL],
    ind_FR: [mats.indFR],
    ind_RL: [mats.indRL],
    ind_RR: [mats.indRR],
  };
  const centres = new Map<LampGroup, THREE.Box3>();
  for (const p of pieces) {
    builder.addGeometry(p.geometry, p.matrix, body, material, 'main', { group: true }, { group: LAMP_INDEX[p.group], raycast: false, renderOrder: 1 });
    if (!p.geometry.boundingBox) p.geometry.computeBoundingBox();
    const b = p.geometry.boundingBox!.clone().applyMatrix4(p.matrix);
    centres.set(p.group, centres.get(p.group)?.union(b) ?? b);
  }
  const proxies = {} as Record<LampGroup, THREE.Mesh>;
  for (const g of LAMP_GROUPS) {
    const box = centres.get(g);
    const f = opts.fallback?.[g];
    const at = box ? box.getCenter(new THREE.Vector3()) : f ? new THREE.Vector3(...f) : new THREE.Vector3();
    proxies[g] = proxyHandle(`lamp_${g}`, src[g][0]!, body, at);
  }
  const drl = proxies.drl;
  material.onBeforeRender = () => {
    for (let i = 0; i < LAMP_GROUPS.length; i++) {
      const out = glow[i]!.setRGB(0, 0, 0);
      for (const s of src[LAMP_GROUPS[i]!]) {
        _c.copy(s.emissive).multiplyScalar(s.emissiveIntensity);
        out.setRGB(Math.max(out.r, _c.r), Math.max(out.g, _c.g), Math.max(out.b, _c.b));
      }
    }
    sweep.value = drl.scale.x;
  };
  return { material, proxies };
}

// ───────────────────────── battery skateboard ─────────────────────────

export interface BatteryLayout {
  /** module box size (x, y, z) */
  size: Vec3;
  /** column centres: [right (−X), left (+X)]; modules are numbered front → rear, right then left */
  xs: [number, number];
  /** row centres, front → rear */
  zs: number[];
  /** module centre height */
  y: number;
  /** optional tray plate under the modules */
  tray?: { size: Vec3; at: Vec3 };
}

export function moduleMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: '#0F2240',
    emissive: new THREE.Color(TOKENS.seriesA),
    emissiveIntensity: 0.35,
    roughness: 0.5,
    metalness: 0.3,
    toneMapped: false,
  });
}

/** Eight modules in one draw (per-module glow from their proxy handles) + one draw of edges. */
export function buildBattery(
  builder: BatchBuilder,
  body: THREE.Object3D,
  layout: BatteryLayout,
  edgeMaterial: THREE.LineBasicMaterial,
  trayMaterial: THREE.Material,
): { proxies: THREE.Mesh[]; edges: THREE.LineSegments; material: THREE.MeshStandardMaterial } {
  const material = moduleMaterial();
  material.name = 'modules';
  const n = layout.zs.length * 2;
  const { glow } = groupEmissive(material, n, 'modules');
  const box = new THREE.BoxGeometry(...layout.size);
  const edgeSrc = new THREE.EdgesGeometry(box, 30);
  const ep = edgeSrc.getAttribute('position');
  const edgePos = new Float32Array(ep.count * 3 * n);
  const proxies: THREE.Mesh[] = [];
  let k = 0;
  for (const z of layout.zs) {
    for (const x of layout.xs) {
      const m = new THREE.Matrix4().makeTranslation(x, layout.y, z);
      builder.addGeometry(box, m, body, material, 'main', { group: true }, { group: k });
      for (let i = 0; i < ep.count; i++) {
        const o = (k * ep.count + i) * 3;
        edgePos[o] = ep.getX(i) + x;
        edgePos[o + 1] = ep.getY(i) + layout.y;
        edgePos[o + 2] = ep.getZ(i) + z;
      }
      const pm = moduleMaterial();
      pm.name = `module_${k + 1}`;
      proxies.push(proxyHandle(`module_${k + 1}`, pm, body, new THREE.Vector3(x, layout.y, z)));
      k++;
    }
  }
  edgeSrc.dispose();
  if (layout.tray) {
    const tray = new THREE.BoxGeometry(...layout.tray.size);
    builder.addGeometry(tray, new THREE.Matrix4().makeTranslation(...layout.tray.at), body, trayMaterial);
  }
  const eg = new THREE.BufferGeometry();
  eg.setAttribute('position', new THREE.BufferAttribute(edgePos, 3));
  const edges = new THREE.LineSegments(eg, edgeMaterial);
  edges.name = 'module_edges';
  edges.renderOrder = 2;
  edges.raycast = () => {};
  body.add(edges);
  material.onBeforeRender = () => {
    for (let i = 0; i < n; i++) {
      const pm = proxies[i]!.material as THREE.MeshStandardMaterial;
      glow[i]!.copy(pm.emissive).multiplyScalar(pm.emissiveIntensity);
    }
  };
  return { proxies, edges, material };
}

// ───────────────────────── sensor pods ─────────────────────────

export interface PodSpec {
  id: string;
  geometry: THREE.BufferGeometry;
  position: Vec3;
  quaternion?: THREE.Quaternion;
}

/**
 * Pods share the accent batch (with springs, valves…); each pod keeps its own live material on a proxy
 * handle (landing effects clone and dim/brighten them individually).
 */
export function buildPods(
  builder: BatchBuilder,
  body: THREE.Object3D,
  specs: PodSpec[],
  accent: THREE.MeshStandardMaterial,
): Record<string, THREE.Object3D> {
  const { glow } = groupEmissive(accent, Math.max(1, specs.length), 'pods');
  const pods: Record<string, THREE.Mesh> = {};
  const list: THREE.Mesh[] = [];
  specs.forEach((s, i) => {
    const q = s.quaternion ?? new THREE.Quaternion();
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...s.position), q, new THREE.Vector3(1, 1, 1));
    builder.addGeometry(s.geometry, m, body, accent, 'main', { group: true }, { group: i });
    const pm = accent.clone();
    pm.name = `sensor_${s.id}`;
    const h = proxyHandle(`sensor_${s.id}`, pm, body, new THREE.Vector3(...s.position));
    h.quaternion.copy(q);
    pods[s.id] = h;
    list.push(h);
  });
  accent.onBeforeRender = () => {
    for (let i = 0; i < list.length; i++) {
      const pm = list[i]!.material as THREE.MeshStandardMaterial;
      glow[i]!.copy(pm.emissive).multiplyScalar(pm.emissiveIntensity);
    }
  };
  return pods;
}

/** The q1 pod shapes, placed at a model's anchors (missing anchors are skipped). */
export function standardPods(
  anchors: Record<string, Vec3>,
  opts: { radarZ: number; ussZ: number; ussWidth: number; columnAxis: THREE.Vector3 },
): PodSpec[] {
  const out: PodSpec[] = [];
  const add = (id: string, geometry: THREE.BufferGeometry, at?: Vec3, q?: THREE.Quaternion) => {
    const p = at ?? anchors[id];
    if (p) out.push({ id, geometry, position: p, quaternion: q });
    else geometry.dispose();
  };
  add('imu', new THREE.BoxGeometry(0.1, 0.04, 0.1));
  add('gnss', new THREE.CylinderGeometry(0.02, 0.07, 0.07, 3), undefined, new THREE.Quaternion().setFromAxisAngle(Y, Math.PI / 2));
  const radar = anchors.radar;
  add('radar', new THREE.BoxGeometry(0.16, 0.1, 0.03), radar ? [radar[0], radar[1], opts.radarZ] : undefined);
  add('camera', new THREE.BoxGeometry(0.07, 0.03, 0.035));
  add('sas', new THREE.CylinderGeometry(0.03, 0.03, 0.04, 16), undefined, new THREE.Quaternion().setFromUnitVectors(Y, opts.columnAxis));
  add('bms.pack', new THREE.BoxGeometry(0.16, 0.08, 0.12));
  const uss = anchors['uss.rear'];
  add('uss.rear', new THREE.BoxGeometry(opts.ussWidth, 0.02, 0.02), uss ? [uss[0], uss[1], opts.ussZ] : undefined);
  return out;
}

/**
 * The expanded suite's sensor hardware, placed at a model's anchors (missing anchors are skipped): ultrasonic
 * discs flush in both bumpers, ride-height sensor housings, accelerator-position sensor and brake-light switch,
 * motor / inverter thermistors, the battery-coolant pump, flow meter and inlet thermistor, the cell-monitoring
 * board and isolation monitor, the bumper ambient probe and the 12 V battery's terminal sensor.
 * Ultrasonic anchors sit on the bumper skin; their discs stand 5 mm proud of it.
 */
export function expandedPods(anchors: Record<string, Vec3>): PodSpec[] {
  const out: PodSpec[] = [];
  const add = (id: string, geometry: THREE.BufferGeometry, at?: Vec3, q?: THREE.Quaternion) => {
    const p = at ?? anchors[id];
    if (p) out.push({ id, geometry, position: p, quaternion: q });
    else geometry.dispose();
  };
  const alongZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const alongX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  for (const bank of ['r', 'f'] as const)
    for (let i = 1; i <= 4; i++) {
      const id = `uss.${bank}${i}`;
      const a = anchors[id];
      add(id, new THREE.CylinderGeometry(0.026, 0.026, 0.012, 18), a ? [a[0], a[1], a[2] + (bank === 'f' ? 0.005 : -0.005)] : undefined, alongZ);
    }
  for (const c of ['fl', 'fr', 'rl', 'rr']) add(`rh.${c}`, new THREE.BoxGeometry(0.06, 0.045, 0.05));
  add('pedal.acc', new THREE.BoxGeometry(0.05, 0.06, 0.03));
  add('pedal.brk', new THREE.CylinderGeometry(0.013, 0.013, 0.05, 10), undefined, alongZ);
  add('motor.temp', new THREE.CylinderGeometry(0.014, 0.014, 0.06, 10));
  add('inv.temp', new THREE.CylinderGeometry(0.014, 0.014, 0.06, 10));
  add('cool.pump', new THREE.CylinderGeometry(0.045, 0.045, 0.12, 16), undefined, alongX);
  add('cool.flow', new THREE.BoxGeometry(0.07, 0.05, 0.06));
  add('cool.tin', new THREE.CylinderGeometry(0.012, 0.012, 0.05, 10));
  add('bms.vmin', new THREE.BoxGeometry(0.12, 0.03, 0.08)); // cell-monitoring board (min and max cell)
  add('hv.iso', new THREE.BoxGeometry(0.09, 0.04, 0.07));
  add('amb.temp', new THREE.CylinderGeometry(0.012, 0.012, 0.035, 10));
  add('lv.batt', new THREE.BoxGeometry(0.045, 0.03, 0.045));
  return out;
}

// ───────────────────────── suspension ─────────────────────────

export interface SuspensionSpec {
  /** spring/damper lower mount, root space at rest; rides with the wheel carrier */
  bottom: Vec3;
  /** spring/damper upper mount, body space */
  top: Vec3;
  /** lower-arm inner pivot axis centre, body space */
  armInner: Vec3;
  /** lower-arm outer ball joint, root space at rest; rides with the carrier */
  armOuter: Vec3;
  /** half the fore-aft spread of the A-arm's inner pivots */
  armSpread: number;
  coilRadius: number;
  /**
   * Optional ride-height sensor link (additive): from the sensor housing on the body (`linkTop`, body space) to
   * the lower arm (`linkBottom`, root space at rest; rides with the carrier).
   */
  linkTop?: Vec3;
  linkBottom?: Vec3;
}

export interface SuspensionCorner {
  spring: THREE.Object3D;
  arm: THREE.Object3D;
  bottom: THREE.Vector3;
  top: THREE.Vector3;
  armInner: THREE.Vector3;
  armOuter: THREE.Vector3;
  L0: number;
  /** ride-height link, posed like the spring between its body and arm ends */
  link?: { obj: THREE.Object3D; top: THREE.Vector3; bottom: THREE.Vector3; L0: number };
}

class Helix extends THREE.Curve<THREE.Vector3> {
  constructor(
    private readonly r: number,
    private readonly len: number,
    private readonly coils: number,
  ) {
    super();
  }
  override getPoint(t: number, target = new THREE.Vector3()) {
    const a = t * this.coils * Math.PI * 2;
    return target.set(Math.cos(a) * this.r, t * this.len, Math.sin(a) * this.r);
  }
}

const _top = new THREE.Vector3();
const _bot = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _ax = new THREE.Vector3();
const _ay = new THREE.Vector3();
const _az = new THREE.Vector3();
const _mb = new THREE.Matrix4();

/** Pose one corner: spring spans carrier mount → body mount; A-arm hinges on the body, ends at the carrier. */
export function poseSuspension(c: SuspensionCorner, bodyMatrix: THREE.Matrix4, lift: number): void {
  _top.copy(c.top).applyMatrix4(bodyMatrix);
  _bot.copy(c.bottom);
  _bot.y += lift;
  _dir.subVectors(_top, _bot);
  const len = Math.max(0.05, _dir.length());
  c.spring.position.copy(_bot);
  c.spring.quaternion.setFromUnitVectors(Y, _dir.multiplyScalar(1 / len));
  c.spring.scale.set(1, len / c.L0, 1);
  _top.copy(c.armInner).applyMatrix4(bodyMatrix);
  _bot.copy(c.armOuter);
  _bot.y += lift;
  _ax.subVectors(_bot, _top);
  const al = Math.max(0.05, _ax.length());
  _ax.multiplyScalar(1 / al);
  _az.set(0, 0, 1).addScaledVector(_ax, -_ax.z).normalize();
  _ay.crossVectors(_az, _ax);
  _mb.makeBasis(_ax, _ay, _az);
  c.arm.quaternion.setFromRotationMatrix(_mb);
  c.arm.position.copy(_top);
  c.arm.scale.set(al, 1, 1);
  const k = c.link;
  if (k) {
    _top.copy(k.top).applyMatrix4(bodyMatrix);
    _bot.copy(k.bottom);
    _bot.y += lift;
    _dir.subVectors(_top, _bot);
    const ll = Math.max(0.02, _dir.length());
    k.obj.position.copy(_bot);
    k.obj.quaternion.setFromUnitVectors(Y, _dir.multiplyScalar(1 / ll));
    k.obj.scale.set(1, ll / k.L0, 1);
  }
}

/** Coil-over (accent coil + damper) and an A-arm per corner, each one bone in the rig's batches. */
export function buildSuspension(
  builder: BatchBuilder,
  root: THREE.Object3D,
  specs: SuspensionSpec[],
  mats: { coil: THREE.Material; chassis: THREE.Material },
): SuspensionCorner[] {
  const identity = new THREE.Matrix4();
  return specs.map((s, i) => {
    const corner: SuspensionCorner = {
      spring: new THREE.Object3D(),
      arm: new THREE.Object3D(),
      bottom: new THREE.Vector3(...s.bottom),
      top: new THREE.Vector3(...s.top),
      armInner: new THREE.Vector3(...s.armInner),
      armOuter: new THREE.Vector3(...s.armOuter),
      L0: 1,
    };
    corner.spring.name = `spring_${i}`;
    corner.arm.name = `arm_${i}`;
    root.add(corner.spring, corner.arm);
    corner.L0 = corner.top.distanceTo(corner.bottom);
    if (s.linkTop && s.linkBottom) {
      const obj = new THREE.Object3D();
      obj.name = `rh_link_${i}`;
      root.add(obj);
      const top = new THREE.Vector3(...s.linkTop);
      const bottom = new THREE.Vector3(...s.linkBottom);
      corner.link = { obj, top, bottom, L0: Math.max(0.02, top.distanceTo(bottom)) };
    }
    poseSuspension(corner, identity, 0);
    corner.spring.updateMatrixWorld(true);
    corner.arm.updateMatrixWorld(true);
    if (corner.link) {
      // a slim rod with a ball joint at the arm end, one bone in the batches like the spring
      const lk = corner.link;
      lk.obj.updateMatrixWorld(true);
      const rod = new THREE.CylinderGeometry(0.007, 0.007, lk.L0, 6);
      rod.translate(0, lk.L0 / 2, 0);
      const ball = new THREE.SphereGeometry(0.014, 8, 6);
      builder.addGeometry(rod, lk.obj.matrixWorld, lk.obj, mats.coil);
      builder.addGeometry(ball, lk.obj.matrixWorld, lk.obj, mats.chassis);
    }
    const L = corner.L0;
    const coil = new THREE.TubeGeometry(new Helix(s.coilRadius, L * 0.94, 6), 140, 0.009, 6, false);
    coil.translate(0, L * 0.03, 0);
    const damper = new THREE.CylinderGeometry(0.02, 0.02, L, 10);
    damper.translate(0, L / 2, 0);
    const body = new THREE.CylinderGeometry(0.034, 0.034, L * 0.45, 12);
    body.translate(0, L * 0.225, 0);
    const sm = corner.spring.matrixWorld;
    builder.addGeometry(coil, sm, corner.spring, mats.coil);
    builder.addGeometry(damper, sm, corner.spring, mats.chassis);
    builder.addGeometry(body, sm, corner.spring, mats.chassis);
    // A-arm: two links from the inner pivots (±spread along the arm's z) to the ball joint at x = 1
    const am = corner.arm.matrixWorld;
    for (const sz of [1, -1]) {
      const link = new THREE.BoxGeometry(1, 0.03, 0.04);
      link.translate(0.5, 0, 0);
      const ang = Math.atan2(s.armSpread * sz, 1);
      const shear = new THREE.Matrix4().set(1, 0, 0, 0, 0, 1, 0, 0, -Math.tan(ang), 0, 1, s.armSpread * sz, 0, 0, 0, 1);
      link.applyMatrix4(shear);
      builder.addGeometry(link, am, corner.arm, mats.chassis);
    }
    return corner;
  });
}

// ───────────────────────── ghost spin marks ─────────────────────────

/**
 * Asymmetric marks on a wheel's outer face (spin-pivot space): one long spoke with a notch at the rim,
 * two short spokes, a hub ring and a thin tyre outline. Flat, single-sided, facing outboard (+X for side +1, −X for side −1),
 * so the rotation direction and rate read at a glance and far-side wheels don't show through the ghost.
 */
export function spinMarkPieces(R: number, faceX: number, side: number): { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] {
  const out: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  // geometry is authored in the YZ plane facing +X, then mirrored to face outboard on the right side
  const face = new THREE.Matrix4().makeRotationY(side > 0 ? Math.PI / 2 : -Math.PI / 2).setPosition(side * faceX, 0, 0);
  const spoke = (r0: number, r1: number, w: number, ang: number) => {
    const g = new THREE.PlaneGeometry(w, r1 - r0);
    g.translate(0, (r0 + r1) / 2, 0);
    g.applyMatrix4(new THREE.Matrix4().makeRotationZ(side > 0 ? -ang : ang));
    out.push({ geometry: g, matrix: face });
  };
  spoke(0.16 * R, 0.8 * R, 0.016, 0);
  spoke(0.2 * R, 0.5 * R, 0.009, (2 * Math.PI) / 3);
  spoke(0.2 * R, 0.5 * R, 0.009, (-2 * Math.PI) / 3);
  // XY ring sector centred on +Y (12 o'clock at rest)
  out.push({ geometry: new THREE.RingGeometry(0.86 * R, 0.94 * R, 10, 1, Math.PI / 2 - 0.22, 0.44), matrix: face });
  out.push({ geometry: new THREE.RingGeometry(0.09 * R, 0.14 * R, 24, 1), matrix: face });
  // thin outline at the tyre shoulder, so the ghost wheel reads as a wheel and not just as marks
  out.push({ geometry: new THREE.RingGeometry(0.955 * R, 0.975 * R, 64, 1), matrix: face });
  return out;
}
