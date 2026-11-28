import * as THREE from 'three';
import type { Health, SensorReading } from '@/core/contracts';
import { RIDE_HEIGHT_IDS } from '@/core/sensors';
import { SENSOR_ANCHORS, WHEEL_CENTERS } from '@/core/vehicleSpec';
import type { CarRig } from '@/three/car';
import { FRAG_TAIL } from '@/three/env/glsl';
import { TOKENS } from '@/ui/tokens';
import { relaxDots } from './dotSpread';

/** This model's anchors (q1 defaults for rigs that carry none). */
const anchorsOf = (rig: CarRig) => rig.anchors ?? SENSOR_ANCHORS;

/**
 * Sensors that share one hotspot until it is hovered or one of them is selected: then the cluster opens into
 * each member's own marker. The cluster marker shows its worst member (satellite dots = member count).
 */
export interface HotspotCluster {
  id: string;
  label: string;
  members: readonly string[];
}
export const HOTSPOT_CLUSTERS: readonly HotspotCluster[] = [
  { id: 'cluster:uss.rear', label: 'Rear parking sensors', members: ['uss.r1', 'uss.r2', 'uss.r3', 'uss.r4'] },
  { id: 'cluster:uss.front', label: 'Front parking sensors', members: ['uss.f1', 'uss.f2', 'uss.f3', 'uss.f4'] },
  { id: 'cluster:rh', label: 'Ride height', members: RIDE_HEIGHT_IDS },
  { id: 'cluster:pedals', label: 'Pedal sensors', members: ['pedal.acc', 'pedal.brk'] },
  { id: 'cluster:drive', label: 'Drive-unit temperatures', members: ['motor.temp', 'inv.temp'] },
  { id: 'cluster:coolant', label: 'Battery coolant loop', members: ['cool.pump', 'cool.flow', 'cool.tin'] },
  { id: 'cluster:hv', label: 'Battery electronics', members: ['bms.pack', 'bms.vmin', 'bms.vmax', 'hv.iso'] },
];
const CLUSTER_OF = new Map<string, HotspotCluster>(HOTSPOT_CLUSTERS.flatMap((c) => c.members.map((m) => [m, c] as const)));

const VERT = /* glsl */ `
  attribute vec4 aState;   // shape, progress, virtual, emphasis (< 0: hidden)
  attribute vec3 aColor;
  attribute float aCount;  // cluster members (satellite dots), 0 for a single sensor
  attribute float aFade;   // 1, or less while a lamp popover highlights other sensors (and for normal dots)
  attribute float aOnset;  // sim time the marker entered ALARM (pulses for 5 s, then holds)
  attribute vec2 aOffset;  // screen-space nudge (drawing-buffer px) from the dot de-overlap
  uniform vec2 uViewport;  // drawing-buffer px
  uniform float uSize;     // quad size, drawing-buffer px
  varying vec2 vUv;
  varying vec4 vState;
  varying vec3 vColor;
  varying float vCount;
  varying float vFade;
  varying float vOnset;
  void main() {
    vUv = position.xy * 2.0;
    vFade = aFade;
    vOnset = aOnset;
    vState = aState;
    vColor = aColor;
    vCount = aCount;
    if (aState.w < -0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec4 clip = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float s = uSize * (aState.w > 1.5 ? 1.18 : 1.0) * (aState.x < 0.5 && aState.w < 0.5 && aState.z < 0.5 && aCount < 0.5 ? 0.6 : 1.0);
    clip.xy += (position.xy * s + aOffset) / uViewport * 2.0 * clip.w;
    gl_Position = clip;
  }
`;

const FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vState;
  varying vec3 vColor;
  varying float vCount;
  varying float vFade;
  varying float vOnset;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uReduced;
  uniform vec3 uTwin;
  uniform vec3 uAccent;
  uniform vec3 uHalo;
  float fill(float d) { float w = fwidth(d) * 0.9; return 1.0 - smoothstep(-w, w, d); }
  float sdTri(vec2 p, float r) {
    const float k = 1.7320508;
    p.x = abs(p.x) - r;
    p.y = p.y + r / k;
    if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
  }
  void main() {
    vec2 p = vUv;
    float shape = vState.x;
    float r = length(p);
    vec3 col = vec3(0.0);
    float a = 0.0;
    // dark halo keeps every marker legible over bright paint or lamps
    float halo = fill(r - 0.36);
    col = uHalo;
    a = halo * (shape < 0.5 && vCount < 0.5 ? 0.35 : 0.55);
    if (shape < 0.5) {                       // ● NORMAL
      float m = fill(r - 0.24);
      col = mix(col, vColor, m); a = max(a, m);
    } else if (shape < 1.5) {                // ◐ PENDING + persistence arc
      float ring = fill(abs(r - 0.22) - 0.04);
      float halfFill = fill(r - 0.22) * step(p.x, 0.0);
      float m = max(ring, halfFill);
      float ang = fract(atan(p.x, p.y) / 6.2831853 + 1.0);
      float arcBand = fill(abs(r - 0.36) - 0.035);
      float arc = arcBand * step(ang, vState.y);
      float track = arcBand * 0.28;
      col = mix(col, vColor, max(m, max(arc, track)));
      a = max(a, max(m, max(arc, track)));
    } else if (shape < 2.5) {                // ▲ ALARM, pulsing at 1 Hz for 5 s after onset, then steady
      float tri = fill(sdTri(p - vec2(0.0, -0.035), 0.27));
      float age = uTime - vOnset;
      float pulsing = step(0.0, age) * step(age, 5.0) * (1.0 - uReduced);
      float ph = fract(uTime);
      float pr = mix(0.3, 0.92, ph);
      float pulse = fill(abs(r - pr) - 0.035) * (1.0 - ph) * pulsing;
      float still = fill(abs(r - 0.5) - 0.03) * (1.0 - pulsing);
      col = mix(col, vColor, tri);
      a = max(a, tri);
      float ring = max(pulse, still);
      col = mix(col, vColor * 0.9, ring * (1.0 - tri));
      a = max(a, ring * 0.85);
    } else if (shape < 3.5) {                // ◌ STALE (dashed ring, static)
      float ang = atan(p.y, p.x);
      float dash = step(0.45, fract(ang / 6.2831853 * 9.0));
      float m = fill(abs(r - 0.22) - 0.05) * dash;
      col = mix(col, vColor, m); a = max(a, m);
    } else {                                  // ○ NO DATA (hollow)
      float m = fill(abs(r - 0.22) - 0.05);
      col = mix(col, vColor, m); a = max(a, m);
    }
    if (vCount > 0.5) {                       // a cluster: one small satellite dot per member, around the top
      float n = vCount;
      float ang = atan(p.x, p.y);             // 0 at 12 o'clock
      float step0 = 0.62;                     // rad between dots
      float k = floor((ang + step0 * (n - 1.0) * 0.5) / step0 + 0.5);
      float dots = 0.0;
      if (k >= 0.0 && k <= n - 1.0) {
        float a0 = (k - (n - 1.0) * 0.5) * step0;
        vec2 c = 0.46 * vec2(sin(a0), cos(a0));
        dots = fill(length(p - c) - 0.055);
      }
      col = mix(col, vColor, dots); a = max(a, dots);
    }
    if (vState.z > 0.5) {                     // ◆ virtual substitute active
      float dd = (abs(p.x) + abs(p.y) - 0.52) * 0.7071;
      float fr = fill(abs(dd) - 0.028);
      col = mix(col, uTwin, fr); a = max(a, fr);
    }
    if (vState.w > 0.5) {                     // hover / selected ring
      float w = vState.w > 1.5 ? 0.04 : 0.025;
      float ring = fill(abs(r - 0.66) - w);
      col = mix(col, uAccent * (vState.w > 1.5 ? 1.5 : 1.0), ring); a = max(a, ring);
    }
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a * uOpacity * vFade);
    ${FRAG_TAIL}
  }
`;

const SHAPE: Record<Health, number> = { NORMAL: 0, PENDING: 1, ALARM: 2, STALE: 3, NO_DATA: 4 };
const RANK: Record<Health, number> = { NORMAL: 0, NO_DATA: 1, STALE: 2, PENDING: 3, ALARM: 4 };
const MAX = 96;
/** dots whose anchors project closer than this (css px) are nudged apart, by at most DOT_NUDGE_MAX */
const DOT_GAP = 10;
const DOT_NUDGE_MAX = 14;
const CORNER_IDX: Record<string, number> = { fl: 0, fr: 1, rl: 2, rr: 3 };
/** css px around an open cluster's members within which the pointer keeps it open (no flicker). */
const CLUSTER_KEEP_PX = 26;

interface Entry {
  id: string;
  /** sensor ids drawn by this hotspot (a unit and its sub-channels, e.g. imu, imu.ay, imu.gz; a cluster's members) */
  members: string[];
  /** index of each member in the bound sensor list (frames keep the scenario's sensor order) */
  memberIdx: number[];
  /** member currently represented (worst state); hover / click resolve to it */
  rep: string;
  parent: THREE.Object3D;
  local: THREE.Vector3;
  rootLocal: THREE.Vector3;
  /** 'cluster' = the closed cluster's marker; 'child' = a member's own marker, shown while its cluster is open */
  kind: 'single' | 'cluster' | 'child';
  /** for a child: its cluster entry's index; for a cluster: the indices of its children */
  owner: number;
  children: number[];
  /** this frame: not drawn and not pickable */
  hidden: boolean;
}

const _w = new THREE.Vector3();
const _p = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _c = new THREE.Color();

function findSensor(sensors: readonly SensorReading[], id: string): SensorReading | undefined {
  for (let i = 0; i < sensors.length; i++) if (sensors[i]!.id === id) return sensors[i];
  return undefined;
}
const STATE_COL: Record<Health, THREE.Color> = {
  NORMAL: new THREE.Color(TOKENS.state.NORMAL),
  PENDING: new THREE.Color(TOKENS.state.PENDING),
  ALARM: new THREE.Color(TOKENS.state.ALARM),
  STALE: new THREE.Color(TOKENS.state.STALE),
  NO_DATA: new THREE.Color(TOKENS.state.NO_DATA),
};

/** Resolve a sensor id to an attachment on the rig: wheel carriers for wheel sensors, body otherwise. */
export function resolveAnchor(
  rig: CarRig,
  id: string,
): Omit<Entry, 'id' | 'members' | 'memberIdx' | 'rep' | 'kind' | 'owner' | 'children' | 'hidden'> | null {
  const a = anchorsOf(rig)[id];
  const corner = /^(ws|tpms)\.(fl|fr|rl|rr)$/.exec(id)?.[2];
  if (a && corner !== undefined) {
    const c = CORNER_IDX[corner]!;
    const wc = rig.hardpoints?.wheelCenters[c] ?? WHEEL_CENTERS[c]!;
    return {
      parent: rig.carriers[c] ?? rig.body,
      local: new THREE.Vector3(a[0] - wc[0], a[1] - wc[1], a[2] - wc[2]),
      rootLocal: new THREE.Vector3(...a),
    };
  }
  if (a) return { parent: rig.body, local: new THREE.Vector3(...a), rootLocal: new THREE.Vector3(...a) };
  const mod = /^bms\.mod(\d+)$/.exec(id);
  if (mod) {
    const m = rig.modules[Number(mod[1]) - 1];
    if (m) return { parent: rig.body, local: m.position.clone().add(new THREE.Vector3(0, 0.08, 0)), rootLocal: m.position.clone() };
  }
  const lamp = /^lamp\.(\w+)_(l|r)$/.exec(id);
  if (lamp) {
    const o = rig.body.getObjectByName(`lamp_${lamp[1]}_${lamp[2]!.toUpperCase()}`);
    if (o) return { parent: rig.body, local: o.position.clone(), rootLocal: o.position.clone() };
  }
  return null;
}

/**
 * Sensor hotspots: ONE instanced quad set rendered twice (occluded pass at 45 % without depth test, then
 * the depth-tested pass) = 2 draw calls for every sensor. Screen-constant size; state shapes in an SDF
 * shader; ALARM is HDR so it blooms. Picking is done in screen space from the same projected positions.
 * Clustered sensors (HOTSPOT_CLUSTERS) share one marker until hovered or selected.
 */
export class Hotspots {
  readonly group = new THREE.Group();
  private geo: THREE.InstancedBufferGeometry;
  private front: THREE.InstancedMesh;
  private back: THREE.InstancedMesh;
  private matFront: THREE.ShaderMaterial;
  private matBack: THREE.ShaderMaterial;
  private aState: THREE.InstancedBufferAttribute;
  private aColor: THREE.InstancedBufferAttribute;
  private aCount: THREE.InstancedBufferAttribute;
  private aFade: THREE.InstancedBufferAttribute;
  private aOnset: THREE.InstancedBufferAttribute;
  private aOffset: THREE.InstancedBufferAttribute;
  /** bound with the optional cluster markers (view setting "Clusters"); otherwise one dot per channel */
  private clustered = false;
  // de-overlap scratch (no per-frame allocation)
  private readonly offs = new Float32Array(MAX * 2);
  private readonly sx = new Float32Array(MAX);
  private readonly sy = new Float32Array(MAX);
  private readonly vis = new Uint8Array(MAX);
  /** per entry: sim time it entered ALARM (NaN while not in alarm) */
  private onset: number[] = [];
  private entries: Entry[] = [];
  /** per entry: packed (shape, virtual, emphasis, progress, hidden) of what was last written to the attributes */
  private lastKey: number[] = [];
  private rig: CarRig | null = null;
  private idsKey = '';
  /** sensor ids of the last bind, in frame order (compared without allocating each frame) */
  private boundIds: string[] = [];
  /** entry drawing each sensor id while everything is closed (cluster members → their cluster) */
  private lookup = new Map<string, number>();
  /** a clustered member's own (child) entry */
  private childOf = new Map<string, number>();
  /** cluster entries open this frame */
  private open = new Set<number>();
  /** per entry: css x, css y, ndc z, on-screen flag */
  readonly screen = new Float32Array(MAX * 4);
  get ids() {
    return this.entries.map((e) => e.id);
  }

  constructor(scene: THREE.Scene) {
    const plane = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = plane.index;
    this.geo.setAttribute('position', plane.getAttribute('position'));
    this.aState = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.aCount = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
    this.aFade = new THREE.InstancedBufferAttribute(new Float32Array(MAX).fill(1), 1);
    this.aFade.setUsage(THREE.DynamicDrawUsage);
    this.aOnset = new THREE.InstancedBufferAttribute(new Float32Array(MAX).fill(-1e6), 1);
    this.aOnset.setUsage(THREE.DynamicDrawUsage);
    this.aOffset = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
    this.aOffset.setUsage(THREE.DynamicDrawUsage);
    this.aState.setUsage(THREE.DynamicDrawUsage);
    this.aColor.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aState', this.aState);
    this.geo.setAttribute('aColor', this.aColor);
    this.geo.setAttribute('aCount', this.aCount);
    this.geo.setAttribute('aFade', this.aFade);
    this.geo.setAttribute('aOnset', this.aOnset);
    this.geo.setAttribute('aOffset', this.aOffset);
    const uniforms = () => ({
      uViewport: { value: new THREE.Vector2(1, 1) },
      uSize: { value: 44 },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uReduced: { value: 0 },
      uTwin: { value: new THREE.Color(TOKENS.twin).multiplyScalar(1.25) },
      uAccent: { value: new THREE.Color(TOKENS.accent) },
      uHalo: { value: new THREE.Color(TOKENS.void) },
    });
    this.matBack = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: uniforms(), transparent: true, depthWrite: false, depthTest: false });
    this.matBack.uniforms.uOpacity!.value = 0.45;
    this.matFront = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: uniforms(), transparent: true, depthWrite: false });
    this.back = new THREE.InstancedMesh(this.geo, this.matBack, MAX);
    this.front = new THREE.InstancedMesh(this.geo, this.matFront, MAX);
    for (const m of [this.back, this.front]) {
      m.count = 0;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.back.renderOrder = 30;
    this.front.renderOrder = 31;
    scene.add(this.group);
  }

  /** Per-frame bind: re-binds only when the rig, the sensor list or the dot mode changed (no allocation otherwise). */
  bindSensors(rig: CarRig | null, sensors: readonly SensorReading[], clustered = false) {
    if (rig === this.rig && clustered === this.clustered && sensors.length === this.boundIds.length) {
      let same = true;
      for (let i = 0; i < sensors.length; i++)
        if (sensors[i]!.id !== this.boundIds[i]) {
          same = false;
          break;
        }
      if (same) return;
    }
    this.bind(rig, sensors.map((s) => s.id), clustered);
  }

  /**
   * (Re)bind to a rig and a sensor list. By default every channel gets its own dot at its own anchor (or its unit's:
   * imu.ay sits on the IMU), and coincident dots are nudged apart on screen. `clustered` (view setting "Clusters")
   * restores the shared markers: a unit's sub-channels on one dot, and HOTSPOT_CLUSTERS merged until hovered or
   * selected. Sensors without a known anchor get no dot (they stay in the panels).
   */
  bind(rig: CarRig | null, ids: string[], clustered = false) {
    const key = ids.join('|') + (clustered ? '#clusters' : '');
    if (rig === this.rig && key === this.idsKey) return;
    this.clustered = clustered;
    this.rig = rig;
    this.idsKey = key;
    this.boundIds = ids.slice();
    this.entries = [];
    this.lastKey = [];
    this.onset = [];
    this.lookup.clear();
    this.childOf.clear();
    this.open.clear();
    if (rig) {
      const byKey = new Map<string, Entry>();
      const anchors = anchorsOf(rig);
      const make = (id: string, r: NonNullable<ReturnType<typeof resolveAnchor>>, kind: Entry['kind'], owner = -1): Entry | null => {
        if (this.entries.length >= MAX) return null;
        const e: Entry = { id, members: [], memberIdx: [], rep: id, ...r, kind, owner, children: [], hidden: false };
        this.entries.push(e);
        return e;
      };
      // clusters first need every member's anchor: a cluster with < 2 anchored members is drawn as singles
      const clusterMembers = new Map<string, { id: string; idx: number; r: NonNullable<ReturnType<typeof resolveAnchor>> }[]>();
      for (let idx = 0; clustered && idx < ids.length; idx++) {
        const id = ids[idx]!;
        const c = CLUSTER_OF.get(id);
        if (!c) continue;
        const r = resolveAnchor(rig, id);
        if (!r) continue;
        const list = clusterMembers.get(c.id) ?? [];
        list.push({ id, idx, r });
        clusterMembers.set(c.id, list);
      }
      for (let idx = 0; idx < ids.length; idx++) {
        const id = ids[idx]!;
        if (!clustered) {
          // every channel its own dot
          let own = resolveAnchor(rig, id);
          const unit = id.split('.')[0]!;
          if (!own && unit !== id) own = resolveAnchor(rig, unit);
          if (!own) continue;
          const e = make(id, own, 'single');
          if (!e) continue;
          e.members.push(id);
          e.memberIdx.push(idx);
          continue;
        }
        const cdef = CLUSTER_OF.get(id);
        const cm = cdef ? clusterMembers.get(cdef.id) : undefined;
        if (cdef && cm && cm.length >= 2) {
          let ce = byKey.get(cdef.id);
          if (!ce) {
            // the cluster marker: at its members' centroid, on the body
            const centroid = new THREE.Vector3();
            for (const m of cm) centroid.add(m.r.rootLocal);
            centroid.multiplyScalar(1 / cm.length);
            const made = make(cdef.id, { parent: rig.body, local: centroid.clone(), rootLocal: centroid }, 'cluster');
            if (!made) continue;
            ce = made;
            byKey.set(cdef.id, ce);
          }
          ce.members.push(id);
          ce.memberIdx.push(idx);
          const ci = this.entries.indexOf(ce);
          const me = cm.find((m) => m.id === id)!;
          const child = make(id, me.r, 'child', ci);
          if (child) {
            child.members.push(id);
            child.memberIdx.push(idx);
            ce.children.push(this.entries.length - 1);
            this.childOf.set(id, this.entries.length - 1);
          }
          continue;
        }
        // a unit's sub-channels (imu.ay, imu.gz, camera.fc, radar.tgt…) share the unit's hotspot
        const parent = id.split('.')[0]!;
        const grouped = parent !== id && anchors[parent] !== undefined;
        let k = grouped ? parent : id;
        let r = resolveAnchor(rig, k);
        if (!r && parent !== id && !grouped) {
          k = parent;
          r = resolveAnchor(rig, parent);
        }
        if (!r) continue;
        let e = byKey.get(k);
        if (!e) {
          const made = make(k, r, 'single');
          if (!made) continue;
          e = made;
          byKey.set(k, e);
        }
        e.members.push(id);
        e.memberIdx.push(idx);
      }
    }
    this.entries.forEach((e, i) => {
      if (e.kind === 'child') return;
      for (const m of e.members) if (!this.lookup.has(m)) this.lookup.set(m, i);
      if (!this.lookup.has(e.id)) this.lookup.set(e.id, i);
    });
    // the second mesh shares the instance matrix buffer with the first
    this.back.instanceMatrix = this.front.instanceMatrix;
    this.front.count = this.back.count = this.entries.length;
    for (let i = 0; i < this.entries.length; i++) this.aCount.setX(i, this.entries[i]!.kind === 'cluster' ? this.entries[i]!.members.length : 0);
    this.aCount.needsUpdate = true;
  }

  /** The entry that draws sensor `id` right now (its own marker while its cluster is open), or undefined. */
  private drawn(id: string): number | undefined {
    const c = this.childOf.get(id);
    if (c !== undefined && this.open.has(this.entries[c]!.owner)) return c;
    return this.lookup.get(id);
  }

  /** Where sensor `id` really sits (rig root space): its own anchor even inside a closed cluster (camera focus). */
  rootLocal(id: string): THREE.Vector3 | null {
    const c = this.childOf.get(id);
    if (c !== undefined) return this.entries[c]!.rootLocal;
    const i = this.lookup.get(id);
    return i === undefined ? null : this.entries[i]!.rootLocal;
  }

  /** Index of the hotspot that draws sensor `id` (-1 when it has none). */
  entryOf(id: string): number {
    const i = this.drawn(id);
    return i !== undefined && this.entries[i]!.members.includes(id) ? i : -1;
  }

  /** The member a hotspot currently represents. */
  repOf(i: number): string | null {
    return this.entries[i]?.rep ?? null;
  }

  /** The cluster a sensor belongs to (label + member ids), if any. */
  clusterOf(id: string): HotspotCluster | null {
    return CLUSTER_OF.get(id) ?? null;
  }

  update(
    sensors: readonly SensorReading[],
    camera: THREE.Camera,
    cssW: number,
    cssH: number,
    dpr: number,
    simT: number,
    reduced: boolean,
    selected: string | null,
    hovered: string | null,
    visible: boolean,
    /** sensors to highlight (a lamp popover's channels): their markers ring, every other marker fades */
    focus: ReadonlySet<string> | null = null,
    /** draw NORMAL dots (default; the "Issues only" setting turns them off except in X-ray or while the health table is hovered) */
    showNormal = true,
  ) {
    this.group.visible = visible && this.entries.length > 0;
    if (!this.group.visible) return;
    for (let k = 0; k < 2; k++) {
      const m = k === 0 ? this.matFront : this.matBack;
      (m.uniforms.uViewport!.value as THREE.Vector2).set(cssW * dpr, cssH * dpr);
      m.uniforms.uSize!.value = 44 * dpr;
      m.uniforms.uTime!.value = simT;
      m.uniforms.uReduced!.value = reduced ? 1 : 0;
    }
    // a cluster opens while one of its members is hovered or selected
    this.open.clear();
    for (const id of [hovered, selected]) {
      if (!id) continue;
      const c = this.childOf.get(id);
      if (c !== undefined) this.open.add(this.entries[c]!.owner);
      else {
        const i = this.lookup.get(id);
        if (i !== undefined && this.entries[i]!.kind === 'cluster') this.open.add(i);
      }
    }
    let colorDirty = false;
    let onsetDirty = false;
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i]!;
      e.hidden = e.kind === 'child' ? !this.open.has(e.owner) : e.kind === 'cluster' && this.open.has(i);
      // worst member first: a NORMAL marker is hidden unless asked for (spec §7 rule 7), selected, hovered or lit
      let s0: SensorReading | undefined;
      for (let j = 0; j < e.members.length; j++) {
        const at = sensors[e.memberIdx[j]!];
        const r = at && at.id === e.members[j] ? at : findSensor(sensors, e.members[j]!);
        if (r && (!s0 || RANK[r.health] > RANK[s0.health] || (r.virtual && !s0.virtual && RANK[r.health] === RANK[s0.health]))) s0 = r;
      }
      if (!e.hidden && (!s0 || (s0.health === 'NORMAL' && !s0.virtual)) && !showNormal) {
        let keep = (!!selected && e.members.includes(selected)) || (!!hovered && e.members.includes(hovered));
        if (!keep && focus) for (const m of e.members) if (focus.has(m)) keep = true;
        if (!keep) e.hidden = true;
      }
      e.parent.updateWorldMatrix(true, false);
      _w.copy(e.local).applyMatrix4(e.parent.matrixWorld);
      _mat.makeTranslation(_w.x, _w.y, _w.z);
      this.front.setMatrixAt(i, _mat);
      _p.copy(_w).project(camera);
      const on = !e.hidden && _p.z > -1 && _p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1;
      this.screen[i * 4] = (_p.x * 0.5 + 0.5) * cssW;
      this.screen[i * 4 + 1] = (-_p.y * 0.5 + 0.5) * cssH;
      this.screen[i * 4 + 2] = _p.z;
      this.screen[i * 4 + 3] = on ? 1 : 0;

      // a hotspot shows its worst member (ties keep the unit's own channel); members are looked up by
      // their bound index (frames keep the sensor order), with an id check in case the list was replaced
      const s = s0;
      if (s) e.rep = s.id;
      const health: Health = s?.health ?? 'NO_DATA';
      const prog = s?.persist ? s.persist.count / Math.max(1, s.persist.of) : 0;
      let lit = false;
      if (focus) for (const m of e.members) if (focus.has(m)) lit = true;
      const emph = e.hidden ? -1 : selected && e.members.includes(selected) ? 2 : (hovered && e.members.includes(hovered)) || lit ? 1 : 0;
      // normal markers, when shown, are small dots at 35 % (no bloom); a lamp popover fades the others
      const fade = focus && !lit ? 0.35 : 1;
      // alarm onset (sim time), for the 5 s pulse; a seek backwards restarts it
      const was = this.onset[i];
      const since = health === 'ALARM' ? (was === undefined || Number.isNaN(was) || was > simT ? simT : was) : Number.NaN;
      if (!(since === was || (Number.isNaN(since) && (was === undefined || Number.isNaN(was))))) {
        this.onset[i] = since;
        this.aOnset.setX(i, Number.isNaN(since) ? -1e6 : since);
        onsetDirty = true;
      }
      const key = (((SHAPE[health] * 2 + (s?.virtual ? 1 : 0)) * 4 + emph + 1) * 1000 + Math.round(prog * 100)) * 8 + Math.round(fade * 7);
      if (key !== this.lastKey[i]) {
        this.lastKey[i] = key;
        this.aState.setXYZW(i, SHAPE[health], prog, s?.virtual ? 1 : 0, emph);
        this.aFade.setX(i, fade);
        _c.copy(STATE_COL[health]).multiplyScalar(health === 'ALARM' ? 2.6 : emph === 2 ? 1.25 : 0.95);
        this.aColor.setXYZ(i, _c.r, _c.g, _c.b);
        colorDirty = true;
      }
    }
    const n = this.entries.length;
    for (let i = 0; i < n; i++) {
      this.sx[i] = this.screen[i * 4]!;
      this.sy[i] = this.screen[i * 4 + 1]!;
      this.vis[i] = this.screen[i * 4 + 3]! > 0 ? 1 : 0;
    }
    relaxDots(this.sx, this.sy, this.vis, n, this.offs, DOT_GAP, DOT_NUDGE_MAX);
    for (let i = 0; i < n; i++) {
      const ox = this.offs[i * 2]!;
      const oy = this.offs[i * 2 + 1]!;
      this.screen[i * 4] = this.screen[i * 4]! + ox;
      this.screen[i * 4 + 1] = this.screen[i * 4 + 1]! + oy;
      this.aOffset.setXY(i, ox * dpr, -oy * dpr);
    }
    this.aOffset.needsUpdate = true;
    this.front.instanceMatrix.needsUpdate = true;
    if (onsetDirty) this.aOnset.needsUpdate = true;
    if (colorDirty) {
      this.aState.needsUpdate = true;
      this.aColor.needsUpdate = true;
      this.aFade.needsUpdate = true;
    }
  }

  /**
   * Nearest on-screen hotspot within `radius` css px of (x, y). While a cluster is open and the pointer is still
   * around it, the hovered member `keep` stays hovered even between the members' markers (no flicker).
   */
  pick(x: number, y: number, radius = 16, keep: string | null = null): string | null {
    let best: string | null = null;
    let bd = radius * radius;
    for (let i = 0; i < this.entries.length; i++) {
      if (!this.screen[i * 4 + 3]) continue;
      const dx = this.screen[i * 4]! - x;
      const dy = this.screen[i * 4 + 1]! - y;
      const d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = this.entries[i]!.rep;
      }
    }
    if (best || !keep) return best;
    const c = this.childOf.get(keep);
    const owner = c !== undefined ? this.entries[c]!.owner : -1;
    if (owner < 0 || !this.open.has(owner)) return null;
    // inside the open cluster's footprint: the box around its members' markers (and the closed marker), padded
    let x0 = this.screen[owner * 4]!;
    let x1 = x0;
    let y0 = this.screen[owner * 4 + 1]!;
    let y1 = y0;
    for (const ci of this.entries[owner]!.children) {
      if (!this.screen[ci * 4 + 3]) continue;
      x0 = Math.min(x0, this.screen[ci * 4]!);
      x1 = Math.max(x1, this.screen[ci * 4]!);
      y0 = Math.min(y0, this.screen[ci * 4 + 1]!);
      y1 = Math.max(y1, this.screen[ci * 4 + 1]!);
    }
    const inside = x >= x0 - CLUSTER_KEEP_PX && x <= x1 + CLUSTER_KEEP_PX && y >= y0 - CLUSTER_KEEP_PX && y <= y1 + CLUSTER_KEEP_PX;
    return inside ? keep : null;
  }

  /** Screen position (css px) of an entry, if on screen. */
  screenOf(id: string): [number, number] | null {
    const i = this.drawn(id);
    if (i === undefined || !this.screen[i * 4 + 3]) return null;
    return [this.screen[i * 4]!, this.screen[i * 4 + 1]!];
  }

  /** Screen position (css px) of a sensor's hotspot into `out` (no allocation); false when off screen. */
  screenInto(id: string, out: { x: number; y: number }): boolean {
    const i = this.drawn(id);
    if (i === undefined || !this.screen[i * 4 + 3]) return false;
    out.x = this.screen[i * 4]!;
    out.y = this.screen[i * 4 + 1]!;
    return true;
  }

  dispose() {
    this.group.parent?.remove(this.group);
    this.geo.dispose();
    this.matFront.dispose();
    this.matBack.dispose();
    this.front.dispose();
    this.back.dispose();
  }
}
