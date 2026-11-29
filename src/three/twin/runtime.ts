import * as THREE from 'three';
import { CameraControlsImpl } from '@react-three/drei';
import type { Health, SensorReading, SimController, TellTaleId, TrackGeometry, TwinFrame } from '@/core/contracts';
import { VEHICLE } from '@/core/vehicleSpec';
import type { SeriesStore } from '@/pages/twin/series';
import { reducedMotion, useTwinUi, type CamStatus } from '@/pages/twin/store';
import { fmt } from '@/pages/twin/format';
import { labelHasSize } from '@/pages/twin/sensorMeta';
import { annotationText, channelNames, HEALTH_WORD } from '@/pages/twin/names';
import { tooltipLines } from '@/pages/twin/sensorText';
import { applyPose, type CarRig } from '@/three/car';
import { DataField } from '@/three/env/dataField';
import { DataLane } from '@/three/env/dataLane';
import { GridFloor } from '@/three/env/gridFloor';
import { HoverPad } from '@/three/env/hoverPad';
import { Sky } from '@/three/env/sky';
import { TrackSampler } from '@/three/env/trackSampler';
import { HEALTH_COLOR, HEALTH_GLYPH } from '@/ui/health';
import { TOKENS } from '@/ui/tokens';
import { LAMP_SOURCES } from '@/core/lamps';
import { asStory } from '@/story/storySim';
import { useStoryUi } from '@/pages/twin/story/storyUi';
import { ClusterScreen } from './cluster';
import { createEffectsLayer } from './effects';
import { NO_EFFECTS, type EffectsFrame, type EffectsLayer } from './effectsApi';
import { Director, type CarFrame, type DirectorInput } from './director';
import { Hotspots } from './hotspots';
import { carShare, closeUpLabel, CLOSE_UP_SHARE, layoutLabels, overlaps, type LabelIn, type LabelOut, type Rect, type Side } from './labelLayout';
import type { LabelContent, Overlay } from './overlay';

let controlsInstalled = false;
function installControls() {
  if (controlsInstalled) return;
  CameraControlsImpl.install({
    THREE: {
      Box3: THREE.Box3,
      MathUtils: { clamp: THREE.MathUtils.clamp },
      Matrix4: THREE.Matrix4,
      Quaternion: THREE.Quaternion,
      Raycaster: THREE.Raycaster,
      Sphere: THREE.Sphere,
      Spherical: THREE.Spherical,
      Vector2: THREE.Vector2,
      Vector3: THREE.Vector3,
      Vector4: THREE.Vector4,
    },
  });
  controlsInstalled = true;
}

const MODULE_BASE = new THREE.Color(TOKENS.seriesA);
const MODULE_IDS = Array.from({ length: 32 }, (_, i) => `bms.mod${i + 1}`);
const ORIGIN_CELL = 1000; // re-centre the world every 1 km (float precision on long routes)
/** most labels any layout draws (wide); the runtime's labelMax is set per layout (spec §4.7: 8 / 6 / 3) */
const LABEL_CAP = 8;
/** label placement priority (selected sensors go first, at 100) */
const PRIO: Record<Health, number> = { ALARM: 50, PENDING: 40, STALE: 30, NO_DATA: 30, NORMAL: 20 };
/** css px between a hotspot centre and the start of its leader line (the marker's halo) */
const MARKER_R = 9;
/** director shots that frame the whole car: the lens shift centres the car itself in the free band */
/** layer used only by the shader warm-up render */
const WARM_LAYER = 31;
const CAR_CENTRED = new Set<string>(['heroFront', 'frontQuarter', 'sideTrack', 'rearQuarter', 'chase', 'topDown']);

// per-frame temporaries (L6: nothing in the frame loop allocates)
const _t = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _ray = new THREE.Raycaster();
const _sample = { x: 0, y: 0, z: 0, yaw: 0 };
const _pt = { x: 0, y: 0 };

function healthOf(sensors: readonly SensorReading[], id: string): Health | null {
  for (let i = 0; i < sensors.length; i++) if (sensors[i]!.id === id) return sensors[i]!.health;
  return null;
}

/** Rig-local bounding box of what a rig draws (body, wheels; not the beam pool or pick hulls), once per rig. */
const RIG_BOX = new WeakMap<CarRig, THREE.Box3>();
function rigBox(rig: CarRig): THREE.Box3 {
  let box = RIG_BOX.get(rig);
  if (box) return box;
  box = new THREE.Box3();
  rig.root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(rig.root.matrixWorld).invert();
  const v = new THREE.Vector3();
  const bb = new THREE.Box3();
  const m = new THREE.Matrix4();
  rig.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.name === 'beam' || mesh.name === 'pick_hull' || mesh.name === 'cluster_screen') return;
    if (Array.isArray(mesh.material) || !mesh.material?.visible) return;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos || pos.count === 0) return;
    const sk = mesh as THREE.SkinnedMesh;
    const si = mesh.geometry.getAttribute('skinIndex');
    if (sk.isSkinnedMesh && sk.skeleton && si) {
      // rigid skinning: a vertex sits in its bone's space (see batch.ts)
      const mats = sk.skeleton.bones.map((b) => new THREE.Matrix4().multiplyMatrices(rootInv, b.matrixWorld));
      const stride = pos.count > 20000 ? 3 : 1;
      for (let i = 0; i < pos.count; i += stride) box!.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(mats[si.getX(i)] ?? m.identity()));
    } else {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      box!.union(bb.copy(mesh.geometry.boundingBox!).applyMatrix4(m.multiplyMatrices(rootInv, mesh.matrixWorld)));
    }
  });
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -2.4), new THREE.Vector3(1, 1.5, 2.4));
  RIG_BOX.set(rig, box);
  return box;
}

type IdleHandle = { kind: 'idle' | 'timeout'; id: number };

interface LabelText {
  text: string;
  sub: string;
  health: Health | null;
  count: number;
  of: number;
  virtual: boolean;
}

/**
 * Owns everything the render loop touches. `frame()` is called from the single SceneDriver useFrame and is
 * the only place sim.tick() runs. UI state is read from the zustand store with getState() (no React work);
 * the director's status is published back at ≤ 5 Hz when it changes.
 */
export class TwinRuntime {
  sim: SimController | null = null;
  overlay: Overlay | null = null;
  gl: THREE.WebGLRenderer | null = null;
  scene: THREE.Scene | null = null;
  camera: THREE.PerspectiveCamera | null = null;
  controls: CameraControlsImpl | null = null;
  readonly world = new THREE.Group();
  physical: CarRig | null = null;
  ghost: CarRig | null = null;
  readonly director = new Director();
  hotspots: Hotspots | null = null;
  track: TrackSampler | null = null;
  readonly origin = { x: 0, z: 0 };
  readonly look = { yaw: 0, pitch: 0, fov: 65 };
  invalidate: () => void = () => {};
  /** css px of the canvas element */
  readonly size = { w: 1, h: 1 };
  /**
   * css px of the viewport the HUD covers at the top and the controls at the bottom (measured by the
   * Viewport). The camera's lens is shifted so the director's target sits in the middle of the band left
   * free, and labels stay inside that band.
   */
  readonly safe = { top: 0, bottom: 0 };
  /** Labels drawn at most (spec §4.7: wide 8, mid 6, narrow 3). */
  labelMax = 8;
  /** Longest leader, px (desktop 160, phones 96): a label that needs more is not drawn. */
  leaderMax = 160;
  /** Stage chips (camera status, live status) and AR cards in canvas css px: labels and the feature tag avoid them. */
  private readonly stageObstacles: Rect[] = [];
  /** obstacle rects per source ('chips' from the Viewport, 'effects' from the effects layer) */
  private readonly obstacleSources = new Map<string, Rect[]>();
  /** story effects (part highlight, AR cards, dial warning): src/three/twin/effects.ts */
  effects: EffectsLayer | null = null;
  private effectsDom: HTMLElement | null = null;
  private effectsFrame: EffectsFrame | null = null;
  private flightShown: boolean | null = null;

  private sky: Sky | null = null;
  private grid: GridFloor | null = null;
  private field: DataField | null = null;
  private lane: DataLane | null = null;
  private pad: HoverPad | null = null;
  private cluster: ClusterScreen | null = null;
  private trackGeo: TrackGeometry | null = null;
  private trackKey = '';
  private xray = 0;
  private glass = 1;
  private cabinApplied = false;
  private prevCar = { x: 0, y: 0, z: 0, yaw: 0, ok: false };
  private statusPub = 0;
  private tooltipT = 0;
  private driftT = 0;
  private lastCam = new THREE.Vector3();
  private lastQuat = new THREE.Quaternion();
  private lastFov = 0;
  private framesSince = 0;
  /** rig the current x-ray / glass state was last written to (a swapped-in rig gets it re-applied) */
  private xrayRig: CarRig | null = null;
  // per-frame state reused across frames (L6)
  private readonly car: CarFrame = { x: 0, y: 0, z: 0, yaw: 0 };
  private dirIn: DirectorInput | null = null;
  private readonly anchorOf = (id: string): THREE.Vector3 | null => {
    const hs = this.hotspots;
    if (!hs) return null;
    const dot = id.indexOf('.');
    return hs.rootLocal(id) ?? (dot > 0 ? hs.rootLocal(id.slice(0, dot)) : null);
  };
  private moduleRig: CarRig | null = null;
  private readonly moduleStates: (Health | null)[] = [];
  private readonly placedEntries = new Set<number>();
  /** lamp → its sensor ids (lamps.ts), built once; the network lamp's timed-out channels, refilled per frame */
  private readonly lampSets = new Map<TellTaleId, ReadonlySet<string>>();
  private readonly staleSet = new Set<string>();
  // lens shift (css px; + moves the picture down)
  private shift = 0;
  private shiftTarget = 0;
  private shiftInit = false;
  private readonly offApplied = { w: 0, h: 0, s: Number.NaN };
  // labels
  private readonly band: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private readonly carRect: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private readonly featureRect: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private readonly obstacles: Rect[] = [];
  private readonly labelPool: LabelIn[] = [];
  private readonly labelList: LabelIn[] = [];
  private readonly labelSlot: number[] = [];
  private readonly labelColor: string[] = [];
  private readonly sides = new Map<string, Side>();
  private readonly content: LabelContent = { key: '', glyph: '', color: '', text: '', sub: '', tone: 'sensor' };
  private readonly textCache = new Map<string, LabelText>();
  private layoutOut: LabelOut[] = [];
  private readonly layoutSig = new Float64Array(16 + 4 * 4 + LABEL_CAP * 5);
  private layoutSigN = 0;
  private layoutKeys: string[] = [];
  // shader warm-up (M9)
  private readonly warmed = new WeakSet<object>();
  private warmHandle: IdleHandle | null = null;
  private warmTarget: THREE.WebGLRenderTarget | null = null;
  private warmCam: THREE.PerspectiveCamera | null = null;
  private framesWithRigs = 0;

  constructor(readonly series: SeriesStore) {
    this.world.name = 'World';
  }

  // ───────────────────────── lifetime ─────────────────────────

  attachThree(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, invalidate: () => void) {
    this.gl = gl;
    this.scene = scene;
    this.camera = camera;
    this.invalidate = invalidate;
    camera.far = 3200;
    camera.updateProjectionMatrix();
    this.sky = new Sky(gl, scene);
    this.grid = new GridFloor(scene);
    this.field = new DataField(scene, this.world);
    this.lane = new DataLane(this.world);
    this.pad = new HoverPad(this.world);
    this.hotspots = new Hotspots(scene);
    this.cluster = new ClusterScreen();
    this.effects = createEffectsLayer({ scene, world: this.world, setObstacles: (rects) => this.setObstacleSource('effects', rects), invalidate });
    this.effects.setDom(this.effectsDom);
    installControls();
    const c = new CameraControlsImpl(camera, gl.domElement);
    const A = CameraControlsImpl.ACTION;
    c.mouseButtons.left = A.ROTATE;
    c.mouseButtons.middle = A.DOLLY;
    c.mouseButtons.right = A.ROTATE;
    c.mouseButtons.wheel = A.DOLLY;
    c.touches.one = A.TOUCH_ROTATE;
    c.touches.two = A.TOUCH_DOLLY;
    c.touches.three = A.NONE;
    c.minDistance = 2.8;
    c.maxDistance = 48;
    c.minPolarAngle = 0.12;
    c.maxPolarAngle = 1.6;
    c.smoothTime = 0.2;
    c.draggingSmoothTime = 0.08;
    c.dollySpeed = 0.6;
    c.addEventListener('control', () => {
      this.director.noteManual(performance.now() / 1000);
      invalidate();
    });
    this.controls = c;
    this.trackGeo = null;
    this.trackKey = '';
    this.prevCar.ok = false;
    this.dirIn = null;
    this.shiftInit = false;
    this.offApplied.s = Number.NaN;
    this.framesWithRigs = 0;
  }

  detachThree() {
    const scene = this.scene;
    if (scene) {
      this.sky?.dispose(scene);
      this.grid?.dispose(scene);
      this.field?.dispose(scene);
    }
    this.cancelWarmUp();
    this.warmTarget?.dispose();
    this.warmTarget = null;
    this.lane?.dispose();
    this.pad?.dispose();
    this.hotspots?.dispose();
    this.cluster?.dispose();
    this.effects?.dispose();
    this.effects = null;
    this.effectsFrame = null;
    this.obstacleSources.delete('effects');
    this.controls?.disconnect();
    this.controls?.dispose();
    this.camera?.clearViewOffset();
    this.sky = this.grid = this.field = this.lane = this.pad = this.hotspots = this.cluster = this.controls = null;
    this.gl = this.scene = this.camera = null;
    this.dirIn = null;
  }

  setRigs(physical: CarRig | null, ghost: CarRig | null) {
    this.setRig('physical', physical);
    this.setRig('ghost', ghost);
  }

  /**
   * Hand over the rig now on screen (called in the React commit, before the next frame poses it, so a
   * q1 → glTF upgrade swaps without a pose jump). Per-rig state is re-applied on the next frame.
   */
  setRig(kind: 'physical' | 'ghost', rig: CarRig | null) {
    if ((kind === 'physical' ? this.physical : this.ghost) === rig) return;
    if (kind === 'physical') {
      this.physical = rig;
      this.moduleRig = null;
      this.xrayRig = null;
    } else {
      if (this.cabinApplied) this.applyGhostCabin(this.ghost, false); // the swapped-out rig may come back later
      this.ghost = rig;
      this.cabinApplied = false;
      rig?.root.scale.setScalar(1.003); // never z-fights with the solid car at zero residual
    }
    this.framesWithRigs = 0;
    this.invalidate();
  }

  /** The worker structured-clones the track on every compute: rebuild only when its content changes. */
  private maybeSetTrack(geo: TrackGeometry | null) {
    this.trackGeo = geo;
    const p = geo?.points;
    const key = geo && p
      ? `${p.length}|${geo.length.toFixed(3)}|${geo.closed}|${p[0]},${p[2]},${p[p.length - 3]},${p[p.length - 1]}|${geo.features.map((f) => `${f.kind}@${f.s.toFixed(2)}`).join(',')}|${(geo.obstacles ?? []).map((o) => `${o.id}@${o.x.toFixed(2)},${o.z.toFixed(2)}`).join(',')}|${geo.landmarks?.length ?? 0}`
      : '';
    if (key === this.trackKey) return;
    this.trackKey = key;
    this.setTrack(geo);
  }

  private setTrack(geo: TrackGeometry | null) {
    this.track = geo && geo.points.length >= 6 ? new TrackSampler(geo) : null;
    this.lane?.setTrack(this.track, geo?.features ?? [], geo?.obstacles ?? [], geo?.landmarks ?? []);
    this.field?.setTrack(this.track);
  }

  // ───────────────────────── per frame ─────────────────────────

  frame(rawDt: number) {
    const sim = this.sim;
    const cam = this.camera;
    const gl = this.gl;
    if (!sim || !cam || !gl) return;
    const now = performance.now() / 1000;
    const dt = Math.min(Math.max(rawDt, 0), 0.1);
    const ui = useTwinUi.getState();
    const reduced = reducedMotion(ui);
    const frame = sim.tick(dt); // ← the only tick in the app
    if (sim.track !== this.trackGeo) this.maybeSetTrack(sim.track);
    const dpr = gl.getPixelRatio();
    if (!frame || !this.physical || !this.ghost) {
      this.sky?.update(cam, dpr, now, reduced);
      this.grid?.update(cam, this.origin.x, this.origin.z, 0, 0);
      return;
    }
    if (sim.playing) this.driftT += dt;

    // floating origin: keep render-space coordinates small on long routes
    this.updateOrigin(frame.twin.x, frame.twin.z);

    // poses
    const phys = this.physical;
    const ghost = this.ghost;
    applyPose(phys, frame.physical, frame.t);
    applyPose(ghost, frame.twin, frame.t);
    const inCabinPrev = this.cabinApplied;
    phys.root.visible = ui.lens !== 'twin';
    ghost.root.visible = ui.lens !== 'physical' || inCabinPrev;
    this.colourModules(frame.sensors);

    // camera director
    const car = this.car;
    car.x = frame.twin.x - this.origin.x;
    car.y = frame.twin.hover;
    car.z = frame.twin.z - this.origin.z;
    car.yaw = frame.twin.yaw;
    const cabinRig = ui.lens === 'twin' ? ghost : phys;
    const ctl = this.controls;
    if (ctl) {
      ctl.enabled = this.director.interiorPhase === 'out';
      ctl.getTarget(_t);
    }
    const out = this.director.update(this.directorInput(now, dt, frame, sim, ui, reduced, cabinRig, cam));
    let camMoved = false;
    if (out.kind === 'pose') {
      cam.position.copy(out.pos);
      cam.quaternion.copy(out.quat);
      if (Math.abs(cam.fov - out.fov) > 1e-4 || cam.near !== out.near) {
        cam.fov = out.fov;
        cam.near = out.near;
        cam.updateProjectionMatrix();
      }
      if (ctl && !out.inCabin) ctl.setLookAt(out.pos.x, out.pos.y, out.pos.z, out.target.x, out.target.y, out.target.z, false);
    } else if (ctl) {
      // manual orbit rides with the car: translate the orbit by the car's motion, turn it with the car's yaw
      if (this.prevCar.ok) {
        ctl.getTarget(_t);
        ctl.moveTo(_t.x + car.x - this.prevCar.x, _t.y + car.y - this.prevCar.y, _t.z + car.z - this.prevCar.z, false);
        const dyaw = car.yaw - this.prevCar.yaw;
        if (Math.abs(dyaw) > 1e-6) ctl.rotate(dyaw, 0, false);
      }
      if (cam.near !== 0.1) {
        cam.near = 0.1;
        cam.updateProjectionMatrix();
      }
      camMoved = ctl.update(dt);
    }
    // centre the car in the band the HUD leaves free (no shift inside the cabin): on the director's base
    // shots the projected car itself is centred (their targets can sit metres off the car, e.g. the
    // rear quarter looks at the road behind it); close-ups and manual orbit centre their target
    const active = this.director.interiorPhase === 'out';
    let carY: number | null = null;
    if (active && out.kind === 'pose' && CAR_CENTRED.has(this.director.status.shot)) {
      cam.updateMatrixWorld();
      if (this.projectCar(ui.lens === 'twin' ? ghost : phys, cam)) carY = (this.carRect.y0 + this.carRect.y1) / 2 - (Number.isNaN(this.offApplied.s) ? 0 : this.offApplied.s);
    }
    this.applyLensShift(cam, dt, reduced, active, carY);
    cam.updateMatrixWorld();
    const pc = this.prevCar;
    pc.x = car.x;
    pc.y = car.y;
    pc.z = car.z;
    pc.yaw = car.yaw;
    pc.ok = true;

    // cabin: hide the ghost shell (rim + needle stay) and fade the windshield during the fly-in
    const inCabin = out.kind === 'pose' && out.inCabin;
    if (inCabin !== this.cabinApplied) {
      this.applyGhostCabin(ghost, inCabin);
      this.cabinApplied = inCabin;
    }
    const xrayTarget = ui.xray ? 1 : 0;
    const glassTarget = out.kind === 'pose' ? out.glass : 1;
    if (Math.abs(this.xray - xrayTarget) > 1e-3 || Math.abs(this.glass - glassTarget) > 1e-3 || this.xrayRig !== phys) {
      // 360 ms linear ramp (motion token); instant under reduced motion
      const step = reduced ? 1 : dt / 0.36;
      this.xray += Math.max(-step, Math.min(step, xrayTarget - this.xray));
      this.glass = glassTarget;
      this.xrayRig = phys;
      phys.setXray(this.xray);
      const gm = phys.greenhouse.material as THREE.MeshPhysicalMaterial;
      gm.opacity *= this.glass;
      phys.greenhouse.visible = this.glass > 0.02;
      this.invalidate();
    }

    // environment
    const wallT = now;
    this.sky?.update(cam, dpr, wallT, reduced);
    this.grid?.update(cam, this.origin.x, this.origin.z, car.x, car.z);
    this.field?.update(cam, this.origin.x, this.origin.z, wallT, dpr, reduced);
    this.lane?.update(frame.s, frame.s, reduced, frame.speedKmh < -0.5 || frame.gear === 'R');
    this.pad?.update(frame.twin.x, frame.twin.z, frame.twin.yaw, frame.twin.hover - VEHICLE.hover, !inCabin);

    // hotspots + labels
    const spotRig = ui.lens === 'twin' ? ghost : phys;
    const hs = this.hotspots;
    if (hs) {
      hs.bindSensors(spotRig, frame.sensors, ui.dots === 'clusters');
      hs.update(frame.sensors, cam, this.size.w, this.size.h, dpr, frame.t, reduced, ui.selected, ui.hovered, !inCabin, this.lampFocusIds(ui.lampFocus, frame.sensors), ui.dots !== 'issues' || ui.xray || ui.healthHover);
    }
    this.updateLabels(frame, ui.selected, ui.hovered, inCabin, now, spotRig);

    // story effects: part highlight, AR cards, dial warning (the same array while the active set is unchanged)
    const story = asStory(sim)?.story ?? null;
    const activeFx = story ? story.player.effectsAt(frame.t) : NO_EFFECTS;
    const fx = this.effects;
    if (fx) {
      const ef = (this.effectsFrame ??= { t: 0, now: 0, reduced: false, inCabin: false, rig: null, camera: cam, width: 1, height: 1, focusPart: null });
      ef.t = frame.t;
      ef.now = now;
      ef.reduced = reduced;
      ef.inCabin = inCabin;
      ef.rig = spotRig;
      ef.camera = cam;
      ef.width = this.size.w;
      ef.height = this.size.h;
      ef.focusPart = useStoryUi.getState().partFocus;
      fx.update(activeFx, ef);
    }

    // cluster (≤ 15 Hz, only while inside), on the model's own mount behind the wheel
    this.cluster?.attach(cabinRig.cabin.clusterMount);
    this.cluster?.update(frame, now, inCabin || this.director.interiorPhase !== 'out', activeFx);

    // chart history
    this.series.sample(frame, now);

    // director status → HUD (≤ 5 Hz, only on change)
    const st = this.director.status;
    const cur = ui.camStatus;
    const resume = st.resumeIn === null ? null : Math.ceil(st.resumeIn);
    if ((st.mode !== cur.mode || st.shot !== cur.shot || resume !== cur.resumeIn) && now - this.statusPub > 0.2) {
      this.statusPub = now;
      const next: CamStatus = { mode: st.mode, shot: st.shot, resumeIn: resume };
      useTwinUi.setState({ camStatus: next });
    }
    this.overlay?.setDip(this.director.dipAmount(now));

    // paused: keep rendering only while something is still moving (frameloop = demand)
    if (!sim.playing) {
      const moved =
        camMoved ||
        this.lastCam.distanceToSquared(cam.position) > 1e-10 ||
        1 - Math.abs(this.lastQuat.dot(cam.quaternion)) > 1e-10 ||
        Math.abs(this.lastFov - cam.fov) > 1e-5 ||
        Math.abs(this.shift - this.shiftTarget) > 0.05 ||
        this.director.dipAmount(now) > 0 ||
        this.director.interiorPhase === 'entering' ||
        this.director.interiorPhase === 'exiting';
      if (moved || this.framesSince < 2) this.invalidate();
      this.framesSince = moved ? 0 : this.framesSince + 1;
    } else this.framesSince = 0;
    this.lastCam.copy(cam.position);
    this.lastQuat.copy(cam.quaternion);
    this.lastFov = cam.fov;

    // compile the x-ray / cabin shader variants in idle time, once the first frames are out (M9)
    if (this.framesWithRigs++ === 0) this.scheduleWarmUp(1500);
  }

  /** The director's input, one object reused every frame. */
  private directorInput(
    now: number,
    dt: number,
    frame: TwinFrame,
    sim: SimController,
    ui: ReturnType<typeof useTwinUi.getState>,
    reduced: boolean,
    cabinRig: CarRig,
    cam: THREE.PerspectiveCamera,
  ): DirectorInput {
    let d = this.dirIn;
    if (!d) {
      d = this.dirIn = {
        now,
        dt,
        simT: frame.t,
        playing: sim.playing,
        rate: sim.rate,
        frame,
        car: this.car,
        track: this.track,
        originX: this.origin.x,
        originZ: this.origin.z,
        aspect: 1,
        reduced,
        pin: ui.camPin,
        locked: ui.locked,
        focusId: ui.selected,
        focusSeq: ui.focusSeq,
        interior: ui.interior,
        anchorOf: this.anchorOf,
        body: cabinRig.body,
        root: cabinRig.root,
        cabin: cabinRig.cabin,
        look: this.look,
        camera: cam,
        controlsTarget: _t,
        driftT: this.driftT,
      };
    }
    d.now = now;
    d.dt = dt;
    d.simT = frame.t;
    d.playing = sim.playing;
    d.rate = sim.rate;
    d.frame = frame;
    d.track = this.track;
    d.originX = this.origin.x;
    d.originZ = this.origin.z;
    d.aspect = this.size.w / Math.max(1, this.size.h);
    d.reduced = reduced;
    d.pin = ui.camPin;
    d.locked = ui.locked;
    d.focusId = ui.selected;
    d.focusSeq = ui.focusSeq;
    d.interior = ui.interior;
    d.body = cabinRig.body;
    d.root = cabinRig.root;
    d.cabin = cabinRig.cabin;
    d.camera = cam;
    d.driftT = this.driftT;
    return d;
  }

  /**
   * Lens shift (camera view offset): moves the picture vertically so the car sits in the middle of the
   * band between the top HUD and the bottom controls instead of the canvas centre (audit M3). `carY` is the
   * car's unshifted screen centre (css px) on shots that frame the whole car; otherwise the director's
   * target (the canvas centre) is centred. Eased (≈ 0.12 s); off inside the cabin. Picking, hotspots and
   * labels use the same projection, so they stay aligned.
   */
  private applyLensShift(cam: THREE.PerspectiveCamera, dt: number, reduced: boolean, active: boolean, carY: number | null) {
    const w = Math.max(1, Math.round(this.size.w));
    const h = Math.max(1, Math.round(this.size.h));
    const bandCentre = (this.safe.top + h - this.safe.bottom) / 2;
    const want = carY !== null ? bandCentre - carY : bandCentre - h / 2;
    // (no shift until the canvas has a real size: the safe area is measured in css px of that canvas)
    const target = active && h > 50 ? Math.max(-h * 0.3, Math.min(h * 0.3, want)) : 0;
    this.shiftTarget = target;
    if (reduced || !this.shiftInit) this.shift = target;
    else this.shift += (target - this.shift) * (1 - Math.exp(-dt / 0.12));
    if (Math.abs(this.shift - target) < 0.05) this.shift = target;
    this.shiftInit = true;
    const s = Math.round(this.shift * 10) / 10;
    const a = this.offApplied;
    if (s === a.s && w === a.w && h === a.h && (s === 0 || cam.view?.enabled)) return;
    a.s = s;
    a.w = w;
    a.h = h;
    if (s === 0) cam.clearViewOffset();
    else cam.setViewOffset(w, h, 0, -s, w, h);
  }

  private updateOrigin(x: number, z: number) {
    const ox = Math.round(x / ORIGIN_CELL) * ORIGIN_CELL;
    const oz = Math.round(z / ORIGIN_CELL) * ORIGIN_CELL;
    if (Math.abs(x - this.origin.x) < ORIGIN_CELL * 0.75 && Math.abs(z - this.origin.z) < ORIGIN_CELL * 0.75) return;
    const dx = ox - this.origin.x;
    const dz = oz - this.origin.z;
    this.origin.x = ox;
    this.origin.z = oz;
    this.world.position.set(-ox, 0, -oz);
    this.world.updateMatrixWorld(true);
    if (this.camera) {
      this.camera.position.x -= dx;
      this.camera.position.z -= dz;
    }
    if (this.controls) {
      this.controls.getTarget(_t);
      this.controls.getPosition(_p);
      this.controls.setLookAt(_p.x - dx, _p.y, _p.z - dz, _t.x - dx, _t.y, _t.z - dz, false);
    }
    this.director.shiftOrigin(dx, dz);
    this.prevCar.x -= dx;
    this.prevCar.z -= dz;
  }

  private applyGhostCabin(g: CarRig | null, on: boolean) {
    if (!g) return;
    // the wheel (rim + marker) and the cluster mount stay; the rest of the ghost body hides
    const keepA = g.steeringWheel.parent;
    const keepB = g.cabin?.clusterMount ?? null;
    for (const c of g.body.children) c.visible = on ? c === keepA || c === keepB : true;
    for (const c of g.carriers) c.visible = !on;
  }

  /** Battery modules wear the health colour of their own sensor (bms.modN) where one exists. */
  private colourModules(sensors: readonly SensorReading[]) {
    const rig = this.physical;
    const mods = rig?.modules;
    if (!rig || !mods?.length) return;
    const st = this.moduleStates;
    let changed = this.moduleRig !== rig || st.length !== mods.length;
    this.moduleRig = rig;
    if (st.length !== mods.length) st.length = mods.length;
    for (let i = 0; i < mods.length; i++) {
      const h = healthOf(sensors, MODULE_IDS[i] ?? `bms.mod${i + 1}`);
      if (st[i] !== h) {
        st[i] = h;
        changed = true;
      }
    }
    if (!changed) return;
    for (let i = 0; i < mods.length; i++) {
      const mat = mods[i]!.material as THREE.MeshStandardMaterial;
      const h = st[i];
      if (!h || h === 'NORMAL') {
        mat.emissive.copy(MODULE_BASE);
        mat.emissiveIntensity = 0.35;
      } else {
        mat.emissive.set(HEALTH_COLOR[h]);
        mat.emissiveIntensity = h === 'ALARM' ? 1.8 : 0.9;
      }
    }
  }

  /** Screen rectangle of the car (projected rig box, inflated a little) into this.carRect; false = fills the view. */
  private projectCar(rig: CarRig, cam: THREE.Camera): boolean {
    const b = rigBox(rig);
    const r = this.carRect;
    r.x0 = r.y0 = Infinity;
    r.x1 = r.y1 = -Infinity;
    rig.root.updateWorldMatrix(true, false);
    const W = this.size.w;
    const H = this.size.h;
    for (let i = 0; i < 8; i++) {
      _c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(rig.root.matrixWorld).project(cam);
      if (_c.z <= -1 || _c.z >= 1) return false; // a corner behind the camera: the car fills the view
      const x = (_c.x * 0.5 + 0.5) * W;
      const y = (-_c.y * 0.5 + 0.5) * H;
      if (x < r.x0) r.x0 = x;
      if (x > r.x1) r.x1 = x;
      if (y < r.y0) r.y0 = y;
      if (y > r.y1) r.y1 = y;
    }
    r.x0 -= 4;
    r.y0 -= 4;
    r.x1 += 4;
    r.y1 += 4;
    return true;
  }

  /** Label text, cached per sensor: "{name} · {state}" within 28 characters (spec §4.7 rule 10). */
  private labelText(s: SensorReading): LabelText {
    let c = this.textCache.get(s.id);
    if (!c) {
      c = { text: channelNames(s.id, s.label).tag, sub: '', health: null, count: -2, of: -2, virtual: false };
      this.textCache.set(s.id, c);
    }
    const virtual = !!s.virtual;
    if (c.health !== s.health || c.virtual !== virtual) {
      c.health = s.health;
      c.virtual = virtual;
      const word = s.health === 'NORMAL' && virtual ? 'Virtual value' : HEALTH_WORD[s.health];
      c.sub = annotationText(c.text, word).sub;
    }
    return c;
  }

  /** The stage chips' rectangles (canvas css px), measured by the Viewport whenever they change. */
  setStageObstacles(rects: readonly Rect[]) {
    this.setObstacleSource('chips', rects);
  }

  /** Obstacles from one source (replacing that source's previous rects); labels avoid the union of all sources. */
  setObstacleSource(source: string, rects: readonly Rect[]) {
    this.obstacleSources.set(
      source,
      rects.map((r) => ({ x0: r.x0 - 4, y0: r.y0 - 4, x1: r.x1 + 4, y1: r.y1 + 4 })),
    );
    const o = this.stageObstacles;
    o.length = 0;
    for (const list of this.obstacleSources.values()) for (const r of list) o.push(r);
    this.sigDirty = true;
    this.invalidate();
  }

  /** The DOM layer over the stage where the effects layer draws AR cards (StageOverlay registers it). */
  setEffectsDom(el: HTMLElement | null) {
    this.effectsDom = el;
    this.effects?.setDom(el);
  }

  private updateLabels(frame: TwinFrame, selected: string | null, hovered: string | null, inCabin: boolean, now: number, labelRig: CarRig) {
    const ov = this.overlay;
    const hs = this.hotspots;
    const cam = this.camera;
    if (!ov || !hs || !cam) return;
    ov.begin();
    // labels stay hidden while the director flies the camera, and fade back in once it settles (spec §4.7 rule 9)
    const flight = this.director.inFlight;
    if (flight !== this.flightShown) {
      this.flightShown = flight;
      ov.setFlight(flight);
    }
    if (!inCabin) {
      const W = this.size.w;
      const H = this.size.h;
      // the stage region inset by 12 px: nothing covers the canvas any more, so the whole stage is free
      const band = this.band;
      band.x0 = 12;
      band.y0 = 12;
      band.x1 = Math.max(band.x0 + 40, W - 12);
      band.y1 = Math.max(band.y0 + 28, H - 12);
      const car = this.projectCar(labelRig, cam) ? this.carRect : null;
      const closeUp = carShare(car, band) >= CLOSE_UP_SHARE;
      const obstacles = this.obstacles;
      obstacles.length = 0;
      for (const o of this.stageObstacles) obstacles.push(o);

      // one floating tag for the next physical road feature (no leader; the sensor labels avoid it)
      const nf = frame.nextFeature;
      const t = this.track;
      if (!closeUp && nf && t && nf.kind !== 'curve' && nf.distanceM < 140) {
        let f: (typeof t.geo.features)[number] | undefined;
        for (const x of t.geo.features)
          if (x.label === nf.label) {
            f = x;
            break;
          }
        if (f) {
          t.sample(f.s + f.length / 2, _sample);
          const lat = f.kind === 'bay' ? (f.side === 'right' ? -1 : 1) * (t.halfWidth + 1.45) : 0;
          _p.set(_sample.x + Math.cos(_sample.yaw) * lat - this.origin.x, _sample.y + (f.kind === 'bay' ? 1.9 : 1.15), _sample.z - Math.sin(_sample.yaw) * lat - this.origin.z);
          _p.project(cam);
          if (_p.z > -1 && _p.z < 1 && Math.abs(_p.x) < 1 && Math.abs(_p.y) < 1) {
            const h = nf.heightM !== 0 && !labelHasSize(nf.label) ? ` · ${fmt(Math.abs(nf.heightM), 2)} m` : '';
            const lc = this.content;
            lc.key = 'feature';
            lc.glyph = f.kind === 'pothole' ? '◒' : f.kind === 'bay' ? '▭' : '⌃';
            lc.color = TOKENS.textMid;
            lc.text = `${nf.label}${h}`;
            lc.sub = `${fmt(nf.distanceM, 0)} m`;
            lc.tone = 'feature';
            const slot = ov.label(lc);
            const sz = ov.size(slot);
            const fr = this.featureRect;
            fr.x0 = Math.min(Math.max((_p.x * 0.5 + 0.5) * W - 10, band.x0), Math.max(band.x0, band.x1 - sz.w));
            fr.y0 = Math.min(Math.max((-_p.y * 0.5 + 0.5) * H - 12, band.y0), Math.max(band.y0, band.y1 - sz.h));
            fr.x1 = fr.x0 + sz.w;
            fr.y1 = fr.y0 + sz.h;
            // never over the car: lift it above (or drop it below) the car's rectangle
            if (car && overlaps(fr, car)) {
              const up = car.y0 - 8 - sz.h;
              const down = car.y1 + 8;
              const y = up >= band.y0 ? up : down + sz.h <= band.y1 ? down : fr.y0;
              fr.y0 = y;
              fr.y1 = y + sz.h;
            }
            // and never over a stage chip: below it
            for (const o of this.stageObstacles)
              if (overlaps(fr, o)) {
                fr.y0 = o.y1 + 4;
                fr.y1 = fr.y0 + sz.h;
              }
            if ((car && overlaps(fr, car)) || fr.y1 > band.y1 + 0.5) ov.hide(slot);
            else {
              ov.move(slot, fr.x0, fr.y0);
              obstacles.push(fr);
            }
          }
        }
      }

      // sensor labels: the notable channels (spec §4.7: wide 8, mid 6, narrow 3), one per hotspot; a close-up
      // keeps only the selected one, in the nearest stage corner
      const max = Math.min(LABEL_CAP, Math.max(0, this.labelMax));
      let n = 0;
      const placed = this.placedEntries;
      placed.clear();
      const list = this.labelList;
      list.length = 0;
      for (let k = 0; k < frame.sensors.length && n < max; k++) {
        const s = frame.sensors[k]!;
        const notable = closeUp ? s.id === selected : s.health !== 'NORMAL' || s.virtual || s.id === selected;
        if (!notable || s.id === hovered) continue;
        const ei = hs.entryOf(s.id);
        if (ei < 0 || placed.has(ei) || (hs.repOf(ei) !== s.id && s.id !== selected)) continue;
        if (!hs.screenInto(s.id, _pt)) continue;
        placed.add(ei);
        const virtualOnly = s.virtual && s.health === 'NORMAL';
        const txt = this.labelText(s);
        const lc = this.content;
        lc.key = s.id;
        lc.glyph = virtualOnly ? '◆' : HEALTH_GLYPH[s.health];
        lc.color = virtualOnly ? TOKENS.twin : HEALTH_COLOR[s.health];
        lc.text = txt.text;
        lc.sub = txt.sub;
        lc.tone = 'sensor';
        const slot = ov.label(lc);
        const sz = ov.size(slot);
        let li = this.labelPool[n];
        if (!li) {
          li = { key: '', ax: 0, ay: 0, w: 0, h: 0, prio: 0 };
          this.labelPool[n] = li;
        }
        li.key = s.id;
        li.ax = _pt.x;
        li.ay = _pt.y;
        li.w = sz.w;
        li.h = sz.h;
        li.prio = s.id === selected ? 100 : PRIO[s.health] + (s.virtual ? 5 : 0);
        list.push(li);
        this.labelSlot[n] = slot;
        this.labelColor[n] = lc.color;
        n++;
      }
      if (n) {
        let res: LabelOut[];
        if (closeUp) {
          const one = closeUpLabel(list[0]!, band, obstacles);
          res = [one ?? { key: list[0]!.key, x: Number.NaN, y: Number.NaN, side: 'none', lx: Number.NaN, ly: Number.NaN }];
          this.sigDirty = true; // the next normal frame lays out afresh
        } else
          res = this.layoutChanged(list, car)
            ? (this.layoutOut = layoutLabels(list, car, band, obstacles, this.sides, { maxLeader: this.leaderMax + MARKER_R }))
            : this.layoutOut;
        for (let i = 0; i < n; i++) {
          const r = res[i]!;
          const l = list[i]!;
          if (r.side === 'none') {
            ov.hide(this.labelSlot[i]!); // no fit, no label: it stays in the alarm list and the health table
            continue;
          }
          ov.move(this.labelSlot[i]!, r.x, r.y);
          if (r.side !== 'corner') this.sides.set(r.key, r.side);
          // leader: from the marker's edge to the label's nearest edge
          const dx = r.lx - l.ax;
          const dy = r.ly - l.ay;
          const len = Math.hypot(dx, dy);
          if (len > MARKER_R + 4) ov.leader(l.ax + (dx / len) * MARKER_R, l.ay + (dy / len) * MARKER_R, r.lx, r.ly, this.labelColor[i]!);
        }
      }
    }
    ov.end();
    // hover tooltip (≤ 10 Hz text updates), kept inside the stage: it flips left / up near the far edges
    const tip = ov.tooltip;
    const hp = hovered && !inCabin && hs.screenInto(hovered, _pt);
    let s: SensorReading | undefined;
    if (hovered) for (let i = 0; i < frame.sensors.length; i++) if (frame.sensors[i]!.id === hovered) s = frame.sensors[i];
    if (hp && s) {
      tip.style.display = '';
      if (now - this.tooltipT > 0.1) {
        this.tooltipT = now;
        const lines = tooltipLines(s); // shared with the lamp popovers (sensorText.ts)
        const kids = tip.children;
        for (let i = 0; i < lines.length; i++) {
          const k = kids[i] as HTMLElement | undefined;
          if (k && k.textContent !== lines[i]) k.textContent = lines[i]!;
        }
      }
      const tw = tip.offsetWidth || 240;
      const th = tip.offsetHeight || 84;
      const x = _pt.x + 18 + tw > this.size.w - 8 ? _pt.x - 18 - tw : _pt.x + 18;
      const y = _pt.y + 14 + th > this.size.h - 8 ? _pt.y - 14 - th : _pt.y + 14;
      tip.style.transform = `translate3d(${Math.round(Math.max(8, x))}px, ${Math.round(Math.max(8, y))}px, 0)`;
    } else if (tip.style.display !== 'none') tip.style.display = 'none';
  }

  /** True when the label inputs moved by more than half a pixel since the last layout (else it is reused). */
  private layoutChanged(list: readonly LabelIn[], car: Rect | null): boolean {
    let changed = this.layoutKeys.length !== list.length;
    const b = this.band;
    const o = this.obstacles[this.obstacles.length - 1];
    let k = 0;
    k = this.sigPut(k, car ? car.x0 : -1);
    k = this.sigPut(k, car ? car.y0 : -1);
    k = this.sigPut(k, car ? car.x1 : -1);
    k = this.sigPut(k, car ? car.y1 : -1);
    k = this.sigPut(k, b.y0);
    k = this.sigPut(k, b.y1);
    k = this.sigPut(k, b.x1);
    k = this.sigPut(k, o ? o.x0 : -1);
    k = this.sigPut(k, o ? o.y0 : -1);
    k = this.sigPut(k, o ? o.x1 : -1);
    for (let i = 0; i < list.length; i++) {
      const l = list[i]!;
      if (this.layoutKeys[i] !== l.key) {
        this.layoutKeys[i] = l.key;
        changed = true;
      }
      k = this.sigPut(k, l.ax);
      k = this.sigPut(k, l.ay);
      k = this.sigPut(k, l.w);
      k = this.sigPut(k, l.h);
      k = this.sigPut(k, l.prio);
    }
    this.layoutKeys.length = list.length;
    changed = changed || this.sigDirty || k !== this.layoutSigN;
    this.sigDirty = false;
    this.layoutSigN = k;
    return changed;
  }

  private sigDirty = true;
  /** Write one value of the layout signature; marks it dirty when it moved by more than half a pixel. */
  private sigPut(k: number, v: number): number {
    if (k >= this.layoutSigN || Math.abs(this.layoutSig[k]! - v) > 0.5) {
      this.layoutSig[k] = v;
      this.sigDirty = true;
    }
    return k + 1;
  }

  // ───────────────────────── shader warm-up (M9) ─────────────────────────

  /**
   * The first X-ray toggle used to compile the see-through variants of the paint and trim (transparent,
   * double-sided, two passes) and the first Cabin entry the cluster screen — on the click, as 450 / 360 ms
   * long tasks. After load, in idle time, those variants are compiled AND used once in a tiny off-screen
   * render (scene materials always compile for a render target here, see PostFX), one step per idle
   * callback; a newly swapped-in rig gets its own step. Time-based (not frame-based), so a scene opened
   * paused (frameloop "demand") is warmed too.
   */
  private scheduleWarmUp(delayMs = 0) {
    if (this.warmHandle || !this.gl || !this.nextWarmStep()) return;
    const run = () => {
      this.warmHandle = null;
      const step = this.nextWarmStep();
      if (!step) return;
      step();
      this.scheduleWarmUp();
    };
    const idle = () => {
      if (typeof requestIdleCallback === 'function') this.warmHandle = { kind: 'idle', id: requestIdleCallback(run, { timeout: 4000 }) };
      else this.warmHandle = { kind: 'timeout', id: window.setTimeout(run, 50) };
    };
    if (delayMs > 0)
      this.warmHandle = {
        kind: 'timeout',
        id: window.setTimeout(() => {
          this.warmHandle = null;
          idle();
        }, delayMs),
      };
    else idle();
  }

  private cancelWarmUp() {
    const h = this.warmHandle;
    if (!h) return;
    if (h.kind === 'idle') cancelIdleCallback(h.id);
    else clearTimeout(h.id);
    this.warmHandle = null;
  }

  private nextWarmStep(): (() => void) | null {
    const phys = this.physical;
    if (!this.gl || !this.scene || !this.camera || !phys) return null;
    if (!this.warmed.has(phys)) return () => this.warmXray(phys);
    const cl = this.cluster;
    if (cl && !this.warmed.has(cl)) return () => this.warmCabin(cl);
    return null;
  }

  /**
   * Compile every material below `root` and draw that subtree once into a 4×4 target: drivers without
   * parallel shader compilation link on first USE, so a compile alone would still stall the click. Only
   * the subtree (and the scene's lights, so the program keys match) is drawn, via a dedicated layer, with
   * frustum culling off so it is warmed even when the car is off screen.
   */
  private warmRender(root: THREE.Object3D) {
    const gl = this.gl!;
    const scene = this.scene!;
    const cam = this.camera!;
    this.warmTarget ??= new THREE.WebGLRenderTarget(4, 4, { depthBuffer: true });
    const warmCam = (this.warmCam ??= new THREE.PerspectiveCamera());
    warmCam.copy(cam);
    warmCam.layers.set(WARM_LAYER);
    const culled: THREE.Object3D[] = [];
    root.traverse((o) => {
      o.layers.enable(WARM_LAYER);
      if ((o as THREE.Mesh).isMesh && o.frustumCulled) {
        o.frustumCulled = false;
        culled.push(o);
      }
    });
    const lights: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if ((o as THREE.Light).isLight) {
        o.layers.enable(WARM_LAYER);
        lights.push(o);
      }
    });
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(this.warmTarget);
    gl.compile(root, cam, scene); // every material below the root, hidden or not
    gl.render(scene, warmCam); // …and use them once, so the link status resolves now, not on the click
    gl.setRenderTarget(prev);
    root.traverse((o) => o.layers.disable(WARM_LAYER));
    for (const l of lights) l.layers.disable(WARM_LAYER);
    for (const o of culled) o.frustumCulled = true;
  }

  private warmXray(rig: CarRig) {
    this.warmed.add(rig);
    if (rig !== this.physical || !this.gl) return;
    for (const v of [1, 0]) {
      rig.setXray(v);
      this.warmRender(rig.root);
    }
    this.xrayRig = null; // the next frame re-applies the real x-ray / glass state
    this.invalidate();
  }

  private warmCabin(cluster: ClusterScreen) {
    this.warmed.add(cluster);
    const rig = this.physical;
    if (!rig || !this.gl) return;
    cluster.attach(rig.cabin.clusterMount);
    const vis = cluster.mesh.visible;
    cluster.mesh.visible = true;
    this.warmRender(cluster.mesh);
    cluster.mesh.visible = vis;
    this.invalidate();
  }

  // ───────────────────────── picking ─────────────────────────

  /** The sensors a lamp popover highlights on the car (null when none is open). */
  private lampFocusIds(lamp: TellTaleId | null, sensors: readonly SensorReading[]): ReadonlySet<string> | null {
    if (!lamp) return null;
    const src = LAMP_SOURCES[lamp];
    if (src.timeouts) {
      this.staleSet.clear();
      for (const s of sensors) if (s.health === 'STALE' || s.health === 'NO_DATA') this.staleSet.add(s.id);
      return this.staleSet;
    }
    let set = this.lampSets.get(lamp);
    if (!set) {
      set = new Set(src.ids);
      this.lampSets.set(lamp, set);
    }
    return set;
  }

  pickSensor(x: number, y: number): string | null {
    if (this.director.interiorPhase !== 'out') return null;
    // an open cluster keeps its hovered member while the pointer stays around it (no flicker)
    return this.hotspots?.pick(x, y, 16, useTwinUi.getState().hovered) ?? null;
  }

  pickCar(x: number, y: number): boolean {
    const cam = this.camera;
    const rig = useTwinUi.getState().lens === 'twin' ? this.ghost : this.physical;
    if (!cam || !rig || this.director.interiorPhase !== 'out') return false;
    _ndc.set((x / this.size.w) * 2 - 1, -(y / this.size.h) * 2 + 1);
    _ray.setFromCamera(_ndc, cam);
    const hits = _ray.intersectObject(rig.root, true);
    return hits.some((h) => h.object instanceof THREE.Mesh && h.object.name !== 'beam' && h.object.visible);
  }
}
