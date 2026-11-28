import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { gsap } from 'gsap';
import { applyPose, type CarRig } from '@/three/car';
import { restPose } from '@/core/pose';
import { SENSOR_ANCHORS, VEHICLE } from '@/core/vehicleSpec';
import { story, type Rect, type StageSection } from '@/pages/landing/story';
import { motionPhase } from '@/pages/landing/beats';
import { FAILURES, SENSORS, nb } from '@/pages/landing/content';
import { TOKENS } from '@/ui/tokens';
import { CAM_KEYS, beatShot, resolveShot, shortestTurn, shotRegion, type CameraPose, type Shot } from './shots';
import { aimCamera, beatContent, fitShot, hullRect } from './fit';
import {
  CAM_AFTER_LOCK,
  CAM_FLIGHT,
  CAM_RETARGET,
  FADES,
  REDUCED_FADE,
  STATE_KEYS,
  beatLook,
  beatTiming,
  createLook,
  emptyFrame,
  ss,
  stageFrame,
  wheelLifts,
  type Clocks,
  type Look,
  type Timing,
} from './choreo';
import { BUMP, sizeBump, type FloorHandle } from './Backdrop';
import { ghostFader, highlightPods, overlayGhost, physicalFx, setModuleAlarm, setStale, type PhysicalFx } from './rigFx';
import { loadClips, type ClipName, type ClipSet } from './clips';
import { Player, copyDrive, emptyDrive, mixDrive, type Drive } from './drive';
import {
  CALLOUT_ROOM,
  GATE_CLEAR,
  GUTTER,
  LABEL_INSET,
  LEADER_MAX,
  LEADER_MAX_NARROW,
  PIN_CLEAR,
  STAGE_INSET,
  TAG_ROOM,
  gap,
  inset,
  placeCallout,
  placeLabel,
  rect,
  safeRegion,
  toNdc,
  toPx,
  type CalloutRules,
  type CalloutSpot,
  type Spot,
} from './layout';

export interface Rigs {
  phys: RefObject<CarRig | null>;
  twin: RefObject<CarRig | null>;
  model: RefObject<CarRig | null>;
}

const TAU = Math.PI * 2;
const R = VEHICLE.wheelRadius;
const INTRO = 3.4; // s
const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
/** Body-mounted anchors move with pitch/heave; wheel anchors ride on the unsprung carriers. */
const ON_CARRIER = /^(ws|tpms)\./;
/** Callout sequencing after a beat change: pins pop in one by one once the camera is under way. */
const LABEL_LEAD = 0.42;
const PIN_STAGGER = 0.09;
const CALLOUT_AFTER = 0.16;
/** The old callout has faded out (CSS: 200 ms) by then, so its text can be swapped unseen. */
const TEXT_SWAP = 0.2;
const LABELS_SETTLED = LABEL_LEAD + 3 * PIN_STAGGER + CALLOUT_AFTER + 0.25;
const FAILURE_ANCHORS: readonly (readonly string[])[] = FAILURES.map((f) => [f.anchor]);
/**
 * A frame gap longer than this (a long task, or the loop parked while hidden / covered): the wall-clock motion
 * sequence re-seeks instead of stepping through the gap. Transitions are never cut by a gap — see MAX_DT.
 */
const RESUME_GAP_MS = 400;
/**
 * The most one frame advances the stage clock (s): a gap (a long task, a parked loop) slows the motion down
 * for a frame instead of cutting it short. 0.1 s, not less: a device rendering at 10–15 fps still plays
 * every flight at full speed.
 */
const MAX_DT = 0.1;
/** A breaker left behind by a beat change sinks into the road over this long (s). */
const BUMP_SINK = 0.7;
/** Blend between two motion sources (s). */
const SOURCE_BLEND = 0.9;

/** Rigs gained `anchors` / `hardpoints` along the way; read them defensively so older rigs still work. */
type WithAnchors = { anchors?: Record<string, [number, number, number]> };
type WithHardpoints = { hardpoints?: { wheelbase?: number } };

type Mode = 'flight' | 'reduced' | 'cut';
type Timeline = gsap.core.Timeline;

interface Bound {
  phys: CarRig;
  twin: CarRig;
  model: CarRig;
  fx: PhysicalFx;
  twinFade: (a: number, rim?: number) => void;
  twinLock: (locked: number) => void;
  modelFade: (a: number, rim?: number) => void;
}

interface Runtime {
  t: number;
  frames: number;
  wall: number;
  intro: number;
  introOn: boolean;
  // the beat the stage is in (or flying to)
  serial: number;
  section: StageSection;
  index: number;
  phase: number;
  narrow: boolean;
  still: boolean;
  safe: number;
  width: number;
  height: number;
  motionStart: number;
  /** Beat transitions: paused GSAP timelines, stepped here with the frame's dt. */
  main: Timeline | null;
  cam: Timeline | null;
  cardStart: number[];
  modelStart: number;
  // base motion: baked sim clips (scripted until they load)
  clips: ClipSet | null;
  players: Record<ClipName, Player> | null;
  src: ClipName;
  prevSrc: ClipName;
  blend: number;
  // continuous state, integrated over time
  dist: number;
  spin: number[];
  spinT: number[];
  spinM: number;
  held: { heave: number; pitch: number; roll: number; lift: number[]; steer: number; sw: number };
  bumpZ: number | null;
  bumpL: number;
  bumpH: number;
  /** The breaker's wheel lifts are computed here (scripted, reduced motion, or left behind by a clip). */
  bumpSynth: boolean;
  /** The beat (serial) that laid the breaker; once another beat owns the stage, a leftover sinks away. */
  bumpBeat: number;
  /** 0..1: how far a leftover breaker has sunk into the road. */
  bumpSink: number;
  spawn: number;
  gate: number;
  // label layer
  labelKey: number;
  labelShown: number;
  labelSince: number;
  pinX: number[];
  pinY: number[];
  pinOn: boolean[];
  calloutOn: boolean;
  /** Where the callout chip sits off the car (kept while it fits: no flicker), and its eased position. */
  calloutSpot: CalloutSpot;
  calloutX: number;
  calloutY: number;
  leaderOn: boolean;
  calloutW: number;
  calloutH: number;
  tagW: number[];
  tagH: number[];
  tagX: number[];
  tagY: number[];
  tagOn: boolean[];
  tagSpot: Spot[];
  tagsMeasured: number;
}

function createRuntime(): Runtime {
  return {
    t: 0,
    frames: 0,
    wall: 0,
    intro: 0,
    introOn: false,
    serial: -1,
    section: 'hero',
    index: 0,
    phase: 0,
    narrow: false,
    still: false,
    safe: -1,
    width: 0,
    height: 0,
    motionStart: 0,
    main: null,
    cam: null,
    cardStart: [0, 0, 0, 0, 0],
    modelStart: 0,
    clips: null,
    players: null,
    src: 'cruise',
    prevSrc: 'cruise',
    blend: 1,
    dist: 0,
    spin: [0, 0, 0, 0],
    spinT: [0, 0, 0, 0],
    spinM: 0,
    held: { heave: 0, pitch: 0, roll: 0, lift: [0, 0, 0, 0], steer: 0, sw: 0 },
    bumpZ: null,
    bumpL: BUMP.length,
    bumpH: BUMP.height,
    bumpSynth: false,
    bumpBeat: -1,
    bumpSink: 0,
    spawn: -1,
    gate: 0,
    labelKey: -1,
    labelShown: -1,
    labelSince: 0,
    pinX: [NaN, NaN, NaN, NaN],
    pinY: [NaN, NaN, NaN, NaN],
    pinOn: [false, false, false, false],
    calloutOn: false,
    calloutSpot: 'none',
    calloutX: NaN,
    calloutY: NaN,
    leaderOn: false,
    calloutW: 180,
    calloutH: 30,
    tagW: [0, 0, 0],
    tagH: [0, 0, 0],
    tagX: [NaN, NaN, NaN],
    tagY: [NaN, NaN, NaN],
    tagOn: [false, false, false],
    tagSpot: ['none', 'none', 'none'],
    tagsMeasured: -1,
  };
}

/** Advance a paused timeline by dt; returns null once it has finished (and releases it). */
function step(tl: Timeline | null, dt: number): Timeline | null {
  if (!tl) return null;
  const end = tl.duration();
  const next = tl.time() + dt;
  tl.time(Math.min(next, end));
  if (next < end) return tl;
  tl.kill();
  return null;
}

function finish(tl: Timeline | null): null {
  if (tl) {
    tl.progress(1);
    tl.kill();
  }
  return null;
}

/**
 * Move the stage's look toward `target`. Flights are fixed-duration GSAP timelines that start from the
 * current values, so a beat change mid-flight retargets smoothly instead of jumping.
 */
function transition(r: Runtime, look: Look, target: Look, mode: Mode, cameraOnly: boolean, camTiming: Timing | null) {
  // ---- camera: shortest way round; front-loaded when it interrupts a flight ----
  const inFlight = r.cam !== null;
  r.cam?.kill();
  r.cam = null;
  target.az = look.az + shortestTurn(look.az, target.az);
  if (mode === 'flight') {
    const tm = camTiming ?? (inFlight ? CAM_RETARGET : CAM_FLIGHT);
    const vars: gsap.TweenVars = { duration: tm.dur, ease: tm.ease, lazy: false };
    for (const k of CAM_KEYS) vars[k] = target[k];
    r.cam = gsap.timeline({ paused: true }).to(look, vars, tm.delay);
  } else {
    for (const k of CAM_KEYS) look[k] = target[k]; // reduced motion and resumes: no camera flights
  }
  if (cameraOnly) return;

  // ---- everything else, grouped by timing ----
  r.main?.kill();
  r.main = null;
  if (mode === 'cut') {
    for (const k of STATE_KEYS) look[k] = target[k];
    return;
  }
  const groups = new Map<Timing, gsap.TweenVars>();
  for (const k of STATE_KEYS) {
    if (look[k] === target[k]) continue;
    let tm: Timing;
    if (mode === 'reduced') {
      if (!FADES.has(k)) {
        look[k] = target[k];
        continue;
      }
      tm = REDUCED_FADE;
    } else tm = beatTiming(r.section, r.index, k);
    let vars = groups.get(tm);
    if (!vars) groups.set(tm, (vars = { duration: tm.dur, ease: tm.ease, lazy: false }));
    vars[k] = target[k];
  }
  if (!groups.size) return;
  const tl = gsap.timeline({ paused: true });
  for (const [tm, vars] of groups) tl.to(look, vars, tm.delay);
  r.main = tl;
}

function play(players: Record<ClipName, Player>, name: ClipName, seqT: number, dt: number, rate: number, out: Drive): Drive {
  return name === 'motion' ? players.motion.to(seqT, out) : players[name].advance(dt, rate, out);
}

/** A section's measured stage region (px), mapped onto the current canvas size; null until measured. */
function stageRect(section: StageSection, w: number, h: number, out: Rect): Rect | null {
  const safe = story.safe;
  const r = safe.stage[section];
  if (!r || r.x1 - r.x0 < 1 || r.y1 - r.y0 < 1) return null;
  const sx = safe.width > 0 ? w / safe.width : 1;
  const sy = safe.height > 0 ? h / safe.height : 1;
  out.x0 = r.x0 * sx;
  out.y0 = r.y0 * sy;
  out.x1 = r.x1 * sx;
  out.y1 = r.y1 * sy;
  return out;
}

/**
 * Stage-region framing (UI spec §4.4): the subject is framed inside the section's stage slot, inset by
 * STAGE_INSET, with `room` taken from the top (and `roomBelow` from the bottom) for the twin story's car
 * tags. The copy lives in another grid area, so it cannot overlap the car by construction; carving around
 * the measured text stays as a safety net. Before the first measurement the shot's preferred region
 * (shots.ts REGIONS) is the fallback.
 */
function framedRegion(section: StageSection, s: Shot, narrow: boolean, w: number, h: number, room: number, roomBelow: number): Rect {
  const safe = story.safe;
  const scale = { x: safe.width > 0 ? w / safe.width : 1, y: safe.height > 0 ? h / safe.height : 1 };
  const slot = stageRect(section, w, h, rect(0, 0, 0, 0));
  if (!slot) return safeRegion(toPx(shotRegion(s, narrow), w, h), w, h, safe.top, room, safe.obstacles[section], GUTTER, scale);
  return safeRegion(inset(slot, STAGE_INSET, room, roomBelow), w, h, safe.top, 0, safe.obstacles[section], GUTTER, scale);
}

/** Where labels may sit: the stage region inset by LABEL_INSET, else the viewport below the header. */
function labelBounds(section: StageSection, w: number, h: number, out: Rect): Rect {
  if (stageRect(section, w, h, out)) {
    out.x0 += LABEL_INSET;
    out.y0 += LABEL_INSET;
    out.x1 -= LABEL_INSET;
    out.y1 -= LABEL_INSET;
    return out;
  }
  out.x0 = 8;
  out.y0 = story.safe.top + 6;
  out.x1 = w - 8;
  out.y1 = h - 8;
  return out;
}

/**
 * The one per-frame writer. Reads the active beat (scroll-triggered, from the choreography), plays the
 * transition into it on the clock, drives the cars from the baked sim clips (by time), and writes camera,
 * car poses and the DOM label layer straight into Object3Ds / styles. No React state, no per-frame garbage.
 */
export function Director({
  rigs,
  floor,
  bump,
  onFirstFrame,
}: {
  rigs: Rigs;
  floor: RefObject<FloorHandle | null>;
  bump: RefObject<THREE.Group | null>;
  onFirstFrame: () => void;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;

  const rt = useRef<Runtime>(createRuntime());
  const bound = useRef<Bound | null>(null);
  const look = useMemo(() => createLook(), []);
  const target = useMemo(() => createLook(), []);
  const frame = useMemo(() => emptyFrame(), []);
  const clocks = useMemo<Clocks>(() => ({ t: 0, seq: 0, card: [0, 0, 0, 0, 0], model: 0 }), []);
  const poses = useMemo(() => ({ phys: restPose({ hover: 0 }), twin: restPose({ hover: 0 }), model: restPose({ hover: 0 }) }), []);
  const drives = useMemo(() => ({ cur: emptyDrive(), prev: emptyDrive(), out: emptyDrive() }), []);
  const extra = useMemo(() => [0, 0, 0, 0], []);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const cp = useMemo(() => ({}) as CameraPose, []);
  const boxes = useMemo(
    () => ({
      solid: rect(0, 0, 0, 0),
      model: rect(0, 0, 0, 0),
      twin: rect(0, 0, 0, 0),
      home: rect(0, 0, 0, 0),
      chip: rect(0, 0, 0, 0),
      tag: rect(0, 0, 0, 0),
      bounds: rect(0, 0, 0, 0),
      avoid: [] as Rect[],
      cars: [] as Rect[],
      pool: [] as Rect[],
      rules: { maxLeader: LEADER_MAX, ring: 11, leaderAvoid: [] } as CalloutRules,
      placed: [rect(0, 0, 0, 0), rect(0, 0, 0, 0), rect(0, 0, 0, 0)],
    }),
    [],
  );

  // the baked clips arrive after first paint; until then (or if they fail) motion is scripted
  useEffect(() => {
    let alive = true;
    void loadClips().then((set) => {
      if (!alive || !set) return;
      const r = rt.current;
      r.clips = set;
      r.players = { cruise: new Player(set.cruise), dropout: new Player(set.dropout), motion: new Player(set.motion) };
      r.blend = 1;
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(
    () => () => {
      const r = rt.current;
      r.main = finish(r.main);
      r.cam = finish(r.cam);
      r.serial = -1; // a remount re-enters the current beat with a cut
      r.frames = 0;
      bound.current?.fx.dispose();
      bound.current = null;
    },
    [],
  );

  useFrame((state, rawDt) => {
    const phys = rigs.phys.current;
    const twin = rigs.twin.current;
    const model = rigs.model.current;
    if (!phys || !twin || !model) return;
    const k = bind(bound, phys, twin, model);
    const fx = k.fx;
    const r = rt.current;
    const W = state.size.width;
    const H = state.size.height;

    // ---------------- clocks: vsync-aligned dt, clamped: a gap (long task, parked loop) never cuts a flight ----------------
    const wall = performance.now();
    const first = r.frames === 0;
    const gapped = !first && wall - r.wall > RESUME_GAP_MS;
    r.wall = wall;
    const dt = first ? 1 / 60 : Math.min(Math.max(rawDt, 0), MAX_DT);
    const still = story.reducedMotion;
    r.t += dt;

    // ---------------- beat: chosen by scroll (choreography), played on the clock (here) ----------------
    const b = story.beat;
    const seqT = wall / 1000 - story.motionStart;
    const restart = story.motionStart !== r.motionStart;
    if (restart) {
      r.motionStart = story.motionStart;
      r.spawn = -1;
    }
    const phase = b.section === 'motion' ? (still ? b.index : motionPhase(seqT)) : 0;
    const beatChanged = b.serial !== r.serial || still !== r.still;
    const relayout = story.narrow !== r.narrow || story.safe.version !== r.safe || W !== r.width || H !== r.height;
    if (beatChanged || relayout || phase !== r.phase) {
      const mode: Mode = first || (beatChanged && b.snap) ? 'cut' : still ? 'reduced' : 'flight';
      const from = { section: r.section, index: r.index };
      if (beatChanged && (b.section !== r.section || b.index !== r.index)) {
        if (b.section === 'failures') r.cardStart[b.index] = r.t; // its loop restarts on (re-)entry
        if (b.section === 'twin' && b.index === 1) r.modelStart = r.t; // the open loop starts aligned
        r.spawn = -1;
      }
      // Model → Twin: the estimate appears where the model car is, then glides across and locks on
      if (beatChanged && b.section === 'twin' && b.index === 2 && look.twinA < 0.05 && mode !== 'cut') {
        look.twinDx = frame.model.dx;
        look.twinDz = frame.model.dz;
        look.twinRim = 0;
      }
      r.serial = b.serial;
      r.section = b.section;
      r.index = b.index;
      r.phase = phase;
      r.narrow = story.narrow;
      r.still = still;
      r.safe = story.safe.version;
      r.width = W;
      r.height = H;
      if (beatChanged) beatLook(b.section, b.index, still, target);
      // frame the beat's actual content (both lanes, a lagging car…) inside the region carved around the text
      const s = beatShot(b.section, b.index, phase);
      // twin story: room above the cars for their tags; the pair shot (two cars, two tags) keeps room below too.
      // Callout beats (a sensor, a fault) keep room under the car, so the chip can always hug it from below.
      const calloutBeat = (b.section === 'sensors' && b.index > 0) || b.section === 'failures';
      const below = b.section === 'twin' && b.index === 1 ? TAG_ROOM : calloutBeat ? CALLOUT_ROOM : 0;
      const region = framedRegion(b.section, s, story.narrow, W, H, b.section === 'twin' ? TAG_ROOM : 0, below);
      resolveShot(s, story.narrow, target, toNdc(region, W, H));
      fitShot(target, beatContent(b.section, b.index), region, W, H, b.section === 'hero' || b.section === 'cta' || b.section === 'sensors' ? 0.1 : 0.06);
      const afterLock = beatChanged && from.section === 'twin' && from.index === 1 && b.section === 'twin' && b.index === 2;
      transition(r, look, target, mode, !beatChanged, afterLock ? CAM_AFTER_LOCK : null);
    }
    r.cam = step(r.cam, dt);
    r.main = step(r.main, dt);

    // ---------------- intro (time-based power-on; plays out even if the reader scrolls on) ----------------
    if (first) r.introOn = !still && b.section === 'hero' && window.scrollY < 40;
    let intro = 1;
    if (r.introOn) {
      r.intro += dt;
      if (still || r.intro >= INTRO) r.introOn = false;
      else intro = r.intro / INTRO;
    }

    // ---------------- what the beat adds on the clock: drift, lock-on, fault overlays ----------------
    clocks.t = r.t;
    clocks.seq = seqT;
    clocks.model = r.t - r.modelStart;
    for (let i = 0; i < 5; i++) clocks.card[i] = r.t - r.cardStart[i]!;
    const players = r.players;
    const fr = stageFrame(r.section, r.index, look, clocks, still, players === null, frame);
    const halfWb = ((phys as WithHardpoints).hardpoints?.wheelbase ?? VEHICLE.wheelbase) / 2;

    // ---------------- base motion: the baked sim, by time (or scripted until it loads) ----------------
    const d = drives.out;
    if (players) {
      const want: ClipName = still ? 'cruise' : r.section === 'motion' ? 'motion' : r.section === 'failures' && r.index === 0 ? 'dropout' : 'cruise';
      if (want !== r.src) {
        r.prevSrc = r.src;
        r.src = want;
        r.blend = first ? 1 : 0;
        if (want === 'dropout') players.dropout.seek(0); // the breaker loop restarts on (re-)entry
        if (want === 'motion') players.motion.seek(seqT);
      }
      if (want === 'motion' && (restart || gapped)) players.motion.seek(seqT);
      const rate = still ? 0 : 1;
      play(players, r.src, seqT, dt, r.src === 'cruise' ? fr.rate : rate, drives.cur);
      if (r.blend < 1) {
        r.blend = Math.min(1, r.blend + dt / SOURCE_BLEND);
        play(players, r.prevSrc, seqT, dt, r.prevSrc === 'cruise' ? fr.rate : rate, drives.prev);
        mixDrive(drives.prev, drives.cur, ss(0, 1, r.blend), d);
      } else copyDrive(drives.cur, d);
    } else {
      // scripted: constant-speed body with the scripted pitch / heave / lamps (and breakers below);
      // the twin gets its scripted extras through fr.twin
      d.ds = fr.speed * dt;
      d.p.heave = fr.heave;
      d.p.pitch = fr.pitch;
      d.t.heave = d.t.pitch = 0;
      d.p.roll = d.t.roll = 0;
      d.p.steer = d.t.steer = 0;
      d.p.sw = d.t.sw = 0;
      d.p.lamps = d.t.lamps = (fr.lamps.low ? 1 : 0) | (fr.lamps.drl ? 4 : 0);
      for (let i = 0; i < 4; i++) {
        d.p.lift[i] = d.t.lift[i] = 0;
        d.p.spin[i] = d.t.spin[i] = d.ds / R;
      }
    }
    r.dist += d.ds;
    if (floor.current) floor.current.uniforms.uOffset.value = r.dist % 10; // the grid repeats every 5 m

    // ---------------- breakers: laid in the world; from the clip while it shows one, else they ride the ground ----------------
    if (still) {
      r.bumpZ = fr.bumpStill;
      r.bumpL = BUMP.length;
      r.bumpH = BUMP.height;
      r.bumpSynth = true;
    } else {
      let fromClip = false;
      if (players) {
        const p = r.blend >= 0.5 ? players[r.src] : players[r.prevSrc];
        for (const f of p.clip.features) {
          const z = f.s - p.cur.s;
          if (p.time >= f.t0 && p.time <= f.t1 && z > -14 && z < 16) {
            r.bumpZ = z;
            r.bumpL = f.length;
            r.bumpH = f.height;
            r.bumpBeat = r.serial;
            r.bumpSink = 0;
            fromClip = true;
            break;
          }
        }
      } else if (fr.spawn >= 0 && fr.spawn !== r.spawn) {
        r.spawn = fr.spawn;
        r.bumpZ = fr.spawnZ;
        r.bumpL = BUMP.length;
        r.bumpH = BUMP.height;
        r.bumpBeat = r.serial;
        r.bumpSink = 0;
      }
      if (fromClip) r.bumpSynth = false; // the sim drives over it: its lifts are in the clip
      else if (r.bumpZ !== null) {
        r.bumpZ -= d.ds; // scripted, or left behind by a beat change: it rides the ground
        r.bumpSynth = true;
        if (r.bumpZ < -14 || r.bumpZ > 16) r.bumpZ = null;
        // a prop left behind by an earlier beat (the closing shot parks the car on it) sinks into the road
        if (r.bumpZ !== null && r.bumpBeat !== r.serial) {
          r.bumpSink = Math.min(1, r.bumpSink + dt / BUMP_SINK);
          if (r.bumpSink >= 1) r.bumpZ = null;
        }
      }
      if (r.bumpZ === null) r.bumpSink = 0;
    }
    const bmp = bump.current;
    if (bmp) {
      bmp.visible = r.bumpZ !== null;
      bmp.position.z = r.bumpZ ?? 0;
      sizeBump(bmp, r.bumpL, r.bumpH * (1 - ss(0, 1, r.bumpSink)) + 1e-4);
    }
    const synth = r.bumpZ !== null && r.bumpSynth;
    if (synth) wheelLifts(r.bumpZ, r.bumpL, r.bumpH * (1 - ss(0, 1, r.bumpSink)), halfWb, extra);
    else extra[0] = extra[1] = extra[2] = extra[3] = 0;
    const liftPitch = synth ? (extra[2]! - extra[0]!) / (2 * halfWb) : 0;
    const liftHeave = synth ? 0.42 * (extra[0]! + extra[2]!) : 0;

    // ---------------- wheel spin: measured (per sensor), twin and model ----------------
    const dropFL = fr.fault.dropout && r.bumpZ !== null && r.bumpZ < halfWb + 0.15; // scripted dropout
    const frozen = fr.fault.stale > 0.5;
    for (let i = 0; i < 4; i++) {
      if (!frozen && !(i === 0 && dropFL)) r.spin[i]! += d.p.spin[i]!;
      r.spinT[i]! += d.t.spin[i]!;
    }
    r.spinM += (d.ds + fr.model.vRel * dt) / R;

    // ---------------- camera ----------------
    const drift = still ? 0 : look.drift;
    const dolly = 1 + 0.22 * (1 - easeOut(intro * 1.05));
    // off-axis lens shift puts the target in its (carved) screen region; matrices are updated here so the
    // labels project with this frame's view, not the last one
    aimCamera(
      look,
      W / Math.max(1, H),
      look.az + Math.sin((r.t * TAU) / 30) * 6 * drift,
      look.el + Math.sin((r.t * TAU) / 22) * 0.9 * drift,
      dolly,
      camera,
      cp,
    );

    // ---------------- physical (measured) car: the sim pose; frozen while its link is out ----------------
    const tPose = still ? 0.1 : r.t; // reduced motion: hazards and alarms hold a steady "on" phase
    const hp = r.held;
    if (!frozen) {
      // fr.gain: the brake phase draws the body's dive ×3 (labelled in its copy); 1 everywhere else
      hp.heave = (d.p.heave + (players ? fr.heave : 0)) * fr.gain + liftHeave;
      hp.pitch = (d.p.pitch + (players ? fr.pitch : 0)) * fr.gain + liftPitch;
      hp.roll = d.p.roll;
      for (let i = 0; i < 4; i++) hp.lift[i] = Math.max(d.p.lift[i]!, extra[i]!);
      hp.steer = d.p.steer;
      hp.sw = d.p.sw;
    }
    const pp = poses.phys;
    pp.z = fr.fault.staleLag;
    pp.pitch = hp.pitch;
    pp.heave = hp.heave;
    pp.roll = hp.roll;
    pp.steer = hp.steer + fr.steer;
    pp.steeringWheel = hp.sw + fr.steer * VEHICLE.steeringRatio;
    for (let i = 0; i < 4; i++) {
      pp.wheelLift[i] = hp.lift[i]!;
      pp.wheelSpin[i] = r.spin[i]!;
    }
    const bits = d.p.lamps;
    const L = pp.lamps;
    L.low = fr.lamps.low && (bits & 1) !== 0;
    L.drl = fr.lamps.drl && (bits & 4) !== 0;
    L.brake = fr.lamps.brake || (bits & 8) !== 0;
    L.reverse = fr.lamps.reverse || (bits & 16) !== 0;
    L.hazard = fr.lamps.hazard || (bits & 128) !== 0;
    if (frozen) L.brake = L.reverse = false;
    applyPose(phys, pp, tPose);

    // intro: wireframe → paint, DRL sweeps out from the centre, then the low beams
    const kDrl = easeOut((intro * INTRO - 0.45) / 0.8);
    const kLow = easeOut((intro * INTRO - 1.45) / 0.25);
    if (fx.drl) fx.drl.scale.x = Math.max(0.001, kDrl);
    if (fx.drlMat) fx.drlMat.emissiveIntensity *= kDrl;
    if (fx.lowMat) fx.lowMat.emissiveIntensity *= kLow;
    const materialise = ss(0.95 / INTRO, 2.7 / INTRO, intro);
    phys.setXray(Math.max(look.xray, 1 - materialise));
    setStale(fx, fr.fault.stale); // after setXray, which resets the edge opacity it scales
    setModuleAlarm(fx, look.hot, still ? 0.25 : r.t);

    // ---------------- twin ghost (estimate): the sim's twin pose, gliding in and locked on ----------------
    const tp = poses.twin;
    tp.x = fr.twin.dx;
    tp.z = fr.twin.dz;
    tp.pitch = d.t.pitch + fr.twin.pitch + liftPitch;
    tp.heave = d.t.heave + fr.twin.heave + liftHeave;
    tp.roll = d.t.roll;
    tp.steer = d.t.steer;
    tp.steeringWheel = d.t.sw;
    for (let i = 0; i < 4; i++) {
      tp.wheelLift[i] = Math.max(d.t.lift[i]!, extra[i]!);
      tp.wheelSpin[i] = r.spinT[i]!;
    }
    // locked, it sits a hair proud of the solid body so its rim outlines the car instead of muddying it
    twin.root.scale.setScalar(1.004 + 0.008 * look.twinRim);
    applyPose(twin, tp, tPose);
    k.twinFade(look.twinA, look.twinRim);
    // locked on (not gliding in, not in its own lane): the rim draws over the solid car, never under it
    k.twinLock(look.twinRim * (1 - Math.min(1, Math.abs(look.twinDx) / 0.3)));

    // ---------------- open-loop model: the twin's physics in its own lane, drifting (illustrative) ----------------
    const mp = poses.model;
    mp.x = fr.model.dx;
    mp.z = fr.model.dz;
    mp.yaw = fr.model.yaw;
    mp.pitch = d.t.pitch;
    mp.heave = d.t.heave;
    mp.roll = d.t.roll;
    for (let i = 0; i < 4; i++) mp.wheelSpin[i] = r.spinM;
    applyPose(model, mp, tPose);

    // never let the model car's silhouette touch the solid car's on screen: gate it on the projected gap
    const size = state.size;
    phys.root.updateMatrixWorld();
    model.root.updateMatrixWorld();
    hullRect(phys.root.matrixWorld, camera, W, H, tmp, boxes.solid);
    hullRect(model.root.matrixWorld, camera, W, H, tmp, boxes.model);
    const clear = gap(boxes.solid, boxes.model);
    const gateTo = look.modelA > 0.001 ? ss(GATE_CLEAR[0], GATE_CLEAR[1], clear) : 0;
    r.gate += (gateTo - r.gate) * (1 - Math.exp(-dt / 0.07));
    const modelAlpha = look.modelA * (first ? gateTo : r.gate);
    k.modelFade(modelAlpha);

    // ---------------- labels: sensor / failure callouts, and the twin story's car tags ----------------
    const sensor = fr.sensor >= 0 ? SENSORS[fr.sensor] : undefined;
    const failure = fr.failure >= 0 ? FAILURES[fr.failure] : undefined;
    const anchors = sensor ? sensor.anchors : failure ? (FAILURE_ANCHORS[fr.failure] ?? null) : null;
    highlightPods(fx, anchors);
    const key = sensor ? fr.sensor : failure ? 100 + fr.failure : -1;
    const obstacles = story.safe.obstacles[r.section];
    // every car on screen, for the callout to stay off; the chip hugs the solid car (with its locked twin)
    const cars = boxes.cars;
    cars.length = 0;
    cars.push(boxes.solid);
    const home = boxes.home;
    home.x0 = boxes.solid.x0;
    home.y0 = boxes.solid.y0;
    home.x1 = boxes.solid.x1;
    home.y1 = boxes.solid.y1;
    if (look.twinA > 0.05) {
      twin.root.updateMatrixWorld();
      hullRect(twin.root.matrixWorld, camera, W, H, tmp, boxes.twin);
      cars.push(boxes.twin);
      if (gap(boxes.solid, boxes.twin) < 0) {
        home.x0 = Math.min(home.x0, boxes.twin.x0);
        home.y0 = Math.min(home.y0, boxes.twin.y0);
        home.x1 = Math.max(home.x1, boxes.twin.x1);
        home.y1 = Math.max(home.y1, boxes.twin.y1);
      }
    }
    if (modelAlpha > 0.05) cars.push(boxes.model);
    placeCallouts(anchors, key, sensor, failure, phys, camera, size, tmp, r, still, obstacles, boxes, dt);
    placeTags(r, look, modelAlpha, boxes, obstacles, size, dt, first);

    if (import.meta.env.DEV) {
      // audit hook (stripped from production builds): projected car boxes and what the stage is doing
      twin.root.updateMatrixWorld();
      const dbg = ((window as unknown as { __stage?: Record<string, unknown> }).__stage ??= {});
      dbg.beat = `${r.section}/${r.index}`;
      dbg.phase = phase;
      dbg.clips = players !== null;
      dbg.src = r.src;
      dbg.solid = { ...boxes.solid };
      dbg.model = modelAlpha > 0.05 ? { ...boxes.model } : null;
      dbg.twin = look.twinA > 0.05 ? { ...hullRect(twin.root.matrixWorld, camera, W, H, tmp, rect(0, 0, 0, 0)) } : null;
      dbg.modelAlpha = modelAlpha;
      dbg.twinA = look.twinA;
      dbg.twinRim = look.twinRim;
      dbg.busy = r.main !== null || r.cam !== null;
      dbg.wheel = r.spin[0];
      dbg.dist = r.dist;
      dbg.t = r.t;
      dbg.tags = r.tagSpot.map((sp, i) => `${sp}:${Math.round(r.tagW[i]!)}x${Math.round(r.tagH[i]!)}`).join(' ');
      dbg.callout = r.calloutOn ? { spot: r.calloutSpot, x0: r.calloutX, y0: r.calloutY, x1: r.calloutX + r.calloutW, y1: r.calloutY + r.calloutH } : null;
      dbg.twinDx = look.twinDx;
      dbg.lag = fr.fault.staleLag;
      dbg.gain = fr.gain;
      dbg.pitch = hp.pitch;
      dbg.bump = r.bumpZ === null ? null : { z: r.bumpZ, sink: r.bumpSink };
      dbg.cpu = performance.now() - wall; // this frame's director work (ms), before three renders
      // overlap QA (§4.8): the subject's box and the stage region it must stay inside
      story.debug = { subject: { ...boxes.solid }, stage: stageRect(r.section, W, H, rect(0, 0, 0, 0)) };
    }

    // ---------------- bookkeeping ----------------
    r.frames++;
    if (r.frames === 2) onFirstFrame();
    // reduced motion renders on demand: keep frames coming only while something still changes
    if (still && (r.main || r.cam || r.frames < 3 || r.t - r.labelSince < LABELS_SETTLED || Math.abs(r.gate - gateTo) > 0.01)) story.invalidate();
  });

  return null;
}

/** Binds the landing-only effects to the rigs on screen, again whenever a rig is swapped. */
function bind(ref: RefObject<Bound | null>, phys: CarRig, twin: CarRig, model: CarRig): Bound {
  const k = ref.current;
  if (k && k.phys === phys && k.twin === twin && k.model === model) return k;
  if (!k) {
    ref.current = {
      phys,
      twin,
      model,
      fx: lit(phys),
      twinFade: ghostFader(twin, undefined, 1),
      twinLock: overlayGhost(twin),
      modelFade: ghostFader(model, TOKENS.model, 0.7),
    };
    return ref.current;
  }
  if (k.phys !== phys) {
    k.fx.dispose();
    k.phys = phys;
    k.fx = lit(phys);
  }
  if (k.twin !== twin) {
    k.twin = twin;
    k.twinFade = ghostFader(twin, undefined, 1);
    k.twinLock = overlayGhost(twin);
  }
  if (k.model !== model) {
    k.model = model;
    k.modelFade = ghostFader(model, TOKENS.model, 0.7);
  }
  return k;
}

function lit(phys: CarRig): PhysicalFx {
  const fx = physicalFx(phys);
  // no beam light on the landing (art direction): the rig keeps its light pool switched off
  for (const b of fx.beams) {
    b.userData.enabled = false;
    b.visible = false;
  }
  return fx;
}

const TAG_ORDER = [1, 0, 2] as const;

const damp = (a: number, b: number, dt: number, tau: number) => (Number.isNaN(a) ? b : a + (b - a) * (1 - Math.exp(-dt / tau)));

/**
 * The twin story's tags: PHYSICAL over the solid car, MODEL over the open-loop car, LOCKED over the pair
 * once the twin has locked on. Each takes the first spot that clears both cars, the text and the other
 * tags (stacking when needed); a tag with nowhere to go stays hidden rather than overlap anything.
 */
function placeTags(
  r: Runtime,
  look: Look,
  modelAlpha: number,
  boxes: { solid: Rect; model: Rect; tag: Rect; bounds: Rect; avoid: Rect[]; placed: Rect[] },
  obstacles: readonly Rect[],
  size: { width: number; height: number },
  dt: number,
  first: boolean,
) {
  const tags = story.labels.tags;
  if (r.tagsMeasured !== story.safe.version) {
    r.tagsMeasured = story.safe.version;
    for (let i = 0; i < tags.length; i++) {
      const el = tags[i];
      r.tagW[i] = el ? el.offsetWidth : 0;
      r.tagH[i] = el ? el.offsetHeight : 0;
    }
  }
  const twinStory = r.section === 'twin';
  const avoid = boxes.avoid;
  avoid.length = 0;
  avoid.push(boxes.solid);
  if (modelAlpha > 0.05) avoid.push(boxes.model);
  for (const o of obstacles) avoid.push(o);
  // tags stay inside the twin story's stage region (inset 8 px), so they can never reach the copy
  const bounds = labelBounds(r.section, size.width, size.height, boxes.bounds);
  // the model's tag first (it has the least room), then the physical car's, then the lock
  for (const i of TAG_ORDER) {
    const el = tags[i];
    if (!el) continue;
    const want =
      i === 0 ? twinStory : i === 1 ? twinStory && modelAlpha > 0.5 : twinStory && r.index === 2 && look.twinA > 0.5 && look.twinRim > 0.85;
    let on = want && r.tagW[i]! > 0;
    if (on) {
      const car = i === 1 ? boxes.model : boxes.solid;
      const spot = placeLabel(car, r.tagW[i]!, r.tagH[i]!, avoid, bounds, r.tagSpot[i]!, boxes.tag);
      r.tagSpot[i] = spot;
      on = spot !== 'none';
      if (on) {
        const placed = boxes.placed[i]!;
        placed.x0 = boxes.tag.x0;
        placed.y0 = boxes.tag.y0;
        placed.x1 = boxes.tag.x1;
        placed.y1 = boxes.tag.y1;
        avoid.push(placed);
        const snap = first || !r.tagOn[i];
        const x = snap ? placed.x0 : damp(r.tagX[i]!, placed.x0, dt, 0.06);
        const y = snap ? placed.y0 : damp(r.tagY[i]!, placed.y0, dt, 0.06);
        if (Math.abs(x - r.tagX[i]!) > 0.05 || Math.abs(y - r.tagY[i]!) > 0.05 || Number.isNaN(r.tagX[i]!)) {
          el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
        }
        r.tagX[i] = x;
        r.tagY[i] = y;
      }
    } else r.tagSpot[i] = 'none';
    if (on !== r.tagOn[i]) {
      r.tagOn[i] = on;
      el.style.opacity = on ? '1' : '0';
    }
  }
}

interface CalloutBoxes {
  /** Every car box on screen (the chip stays off all of them). */
  cars: Rect[];
  /** The box the chip hugs: the solid car, with its locked twin. */
  home: Rect;
  chip: Rect;
  bounds: Rect;
  avoid: Rect[];
  /** Scratch rects for the avoid list (text inflated, pins), reused frame to frame. */
  pool: Rect[];
  /** The callout's leader rules (cap, ring radius, what the leader may not cross), reused frame to frame. */
  rules: CalloutRules;
}

/** Pins (staggered in), then the callout chip for pin 0: off the car, clear of text, cars and every pin. */
function placeCallouts(
  anchors: readonly string[] | null,
  key: number,
  sensor: (typeof SENSORS)[number] | undefined,
  failure: (typeof FAILURES)[number] | undefined,
  rig: CarRig,
  camera: THREE.Camera,
  size: { width: number; height: number },
  v: THREE.Vector3,
  r: Runtime,
  still: boolean,
  obstacles: readonly Rect[],
  boxes: CalloutBoxes,
  dt: number,
) {
  const { pins, callout, leader } = story.labels;
  if (key !== r.labelKey) {
    r.labelKey = key;
    r.labelSince = r.t;
  }
  const since = r.t - r.labelSince;
  if (r.labelShown !== key && (still || since >= TEXT_SWAP)) {
    r.labelShown = key;
    r.calloutSpot = 'none'; // a new chip picks its own best spot
    if (callout) {
      const title = callout.querySelector<HTMLElement>('[data-callout-title]');
      const meta = callout.querySelector<HTMLElement>('[data-callout-meta]');
      // "IMU · 100 Hz" (a rate: data, mono) or "Wheel speed FL · detected in 0.3 s" (prose, sans)
      if (title) title.textContent = sensor ? sensor.short : failure ? failure.channel : '';
      if (meta) {
        meta.textContent = sensor ? `· ${nb(sensor.rate)}` : failure ? `· detected in ${nb(failure.ttd)}` : '';
        meta.dataset.kind = sensor ? 'data' : 'text';
      }
      callout.dataset.state = failure ? failure.state : '';
      const chip = callout.querySelector<HTMLElement>('.l-callout-chip');
      if (chip && key >= 0) {
        r.calloutW = chip.offsetWidth;
        r.calloutH = chip.offsetHeight;
      }
    }
    if (leader) leader.dataset.state = failure ? failure.state : '';
    for (const p of pins) if (p) p.dataset.state = failure ? failure.state : '';
  }
  const lead = still ? 0 : LABEL_LEAD;
  const stagger = still ? 0 : PIN_STAGGER;
  const live = key >= 0 && r.labelShown === key;
  // every annotation lives inside the section's stage region, inset 8 px (§4.7 rule 1)
  const bounds = labelBounds(r.section, size.width, size.height, boxes.bounds);
  const RING = 11;
  rig.root.updateMatrixWorld();

  // ---- pins: projected anchors; a pin whose ring leaves the stage region is hidden (never on text) ----
  for (let i = 0; i < pins.length; i++) {
    const pin = pins[i];
    if (!pin) continue;
    const id = live && since >= lead + i * stagger ? anchors?.[i] : undefined;
    const a = id ? ((rig as WithAnchors).anchors?.[id] ?? SENSOR_ANCHORS[id]) : undefined;
    let on = false;
    if (id && a) {
      v.set(a[0], a[1], a[2]);
      (ON_CARRIER.test(id) ? rig.root : rig.body).localToWorld(v);
      v.project(camera);
      const x = ((v.x + 1) / 2) * size.width;
      const y = ((1 - v.y) / 2) * size.height;
      on =
        v.z < 1 &&
        x - RING >= bounds.x0 &&
        x + RING <= bounds.x1 &&
        y - RING >= bounds.y0 &&
        y + RING <= bounds.y1 &&
        !underText(x, y, RING, obstacles);
      // write only real moves: a parked camera costs no style work (and no strings)
      if (on && (Math.abs(x - r.pinX[i]!) > 0.05 || Math.abs(y - r.pinY[i]!) > 0.05 || !r.pinOn[i])) {
        r.pinX[i] = x;
        r.pinY[i] = y;
        pin.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      }
    }
    if (on !== r.pinOn[i]) {
      r.pinOn[i] = on;
      pin.style.opacity = on ? '1' : '0';
    }
  }

  // ---- the chip: hugging the car (leader ≤ 240 px, 140 px on phones), else docked to the stage edge ----
  let calloutOn = false;
  let leaderOn = false;
  if (callout && r.pinOn[0] && since >= lead + CALLOUT_AFTER) {
    const px = r.pinX[0]!;
    const py = r.pinY[0]!;
    // the chip stays clear of cars, text (8 px) and every pin; its leader may cross neither text nor another pin
    const avoid = boxes.avoid;
    const rules = boxes.rules;
    avoid.length = 0;
    rules.leaderAvoid.length = 0;
    for (const c of boxes.cars) avoid.push(c);
    let n = 0;
    for (const o of obstacles) {
      const t = pooled(boxes.pool, n++, o.x0 - 4, o.y0 - 4, o.x1 + 4, o.y1 + 4);
      avoid.push(t);
      rules.leaderAvoid.push(t);
    }
    for (let i = 0; i < pins.length; i++) {
      if (!r.pinOn[i]) continue;
      const b = pooled(boxes.pool, n++, r.pinX[i]! - PIN_CLEAR, r.pinY[i]! - PIN_CLEAR, r.pinX[i]! + PIN_CLEAR, r.pinY[i]! + PIN_CLEAR);
      avoid.push(b);
      // the leader starts at pin 0's ring; a pin whose ring overlaps it (co-located channels of one device,
      // such as the two pedals) belongs to the same cluster, so the leader may leave through it
      if (i > 0 && Math.hypot(r.pinX[i]! - px, r.pinY[i]! - py) > 2 * RING + 2) rules.leaderAvoid.push(b);
    }
    rules.maxLeader = story.narrow ? LEADER_MAX_NARROW : LEADER_MAX;
    rules.ring = RING;
    const chip = boxes.chip;
    // 'none' only when even a docked chip would overlap something: never an overlap (§4.7 rule 7)
    const spot = placeCallout(px, py, r.calloutW, r.calloutH, boxes.home, avoid, bounds, r.calloutSpot, chip, rules);
    r.calloutSpot = spot;
    if (spot !== 'none') {
      calloutOn = true;
      // the chip eases to a new spot (a hop across the car never flashes); it appears where it lands
      const snap = still || !r.calloutOn;
      const x = snap ? chip.x0 : damp(r.calloutX, chip.x0, dt, 0.08);
      const y = snap ? chip.y0 : damp(r.calloutY, chip.y0, dt, 0.08);
      if (Math.abs(x - r.calloutX) > 0.05 || Math.abs(y - r.calloutY) > 0.05 || Number.isNaN(r.calloutX)) {
        callout.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      }
      r.calloutX = x;
      r.calloutY = y;
      // the leader: from the pin's ring to the chip's nearest edge
      const qx = Math.min(Math.max(px, x), x + r.calloutW);
      const qy = Math.min(Math.max(py, y), y + r.calloutH);
      const dx = qx - px;
      const dy = qy - py;
      const len = Math.hypot(dx, dy);
      if (leader && len > RING + 3) {
        leaderOn = true;
        const ux = dx / len;
        const uy = dy / len;
        leader.style.transform = `translate3d(${(px + ux * RING).toFixed(1)}px,${(py + uy * RING).toFixed(1)}px,0) rotate(${Math.atan2(dy, dx).toFixed(4)}rad) scaleX(${((len - RING) / 100).toFixed(4)})`;
      }
    }
  } else r.calloutSpot = 'none';
  if (callout && calloutOn !== r.calloutOn) {
    r.calloutOn = calloutOn;
    callout.style.opacity = calloutOn ? '1' : '0';
  }
  if (leader && leaderOn !== r.leaderOn) {
    r.leaderOn = leaderOn;
    leader.style.opacity = leaderOn ? '1' : '0';
  }
}

/** The `i`-th scratch rect of `pool` (grown on demand), set to the given box: no per-frame allocation. */
function pooled(pool: Rect[], i: number, x0: number, y0: number, x1: number, y1: number): Rect {
  const r = (pool[i] ??= rect(0, 0, 0, 0));
  r.x0 = x0;
  r.y0 = y0;
  r.x1 = x1;
  r.y1 = y1;
  return r;
}

function underText(x: number, y: number, rad: number, obstacles: readonly Rect[]): boolean {
  for (const o of obstacles) if (x + rad > o.x0 && x - rad < o.x1 && y + rad > o.y0 && y - rad < o.y1) return true;
  return false;
}
