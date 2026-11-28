/**
 * Scenario registry. Every scenario is deterministic for a given seed: the route geometry is fixed,
 * while feature dimensions / positions, stop dwell times and the stop-and-go pattern come from named
 * RNG streams. All data is SYNTHETIC (QUANTARA, illustrative Q1 Compact EV SUV).
 */
import type { FaultSpec, Gear, LandmarkGeometry, ObstacleGeometry, RoadFeature, ScenarioInfo } from './contracts';
import { rngStream, type Rng } from './rng';
import { buildTrack, ROAD_HALF_WIDTH, type RouteSeg, type TrackModel } from './track';
import { VEHICLE } from './vehicleSpec';

export interface SpeedZone {
  s0: number;
  s1: number;
  vKmh: number;
}

export interface SpeedCap {
  s0: number;
  s1: number;
  vKmh: number;
}

export type MissionPhase =
  /** Gear P. `durationS` omitted = until the end. `ignition: false` = lamps off, contactors open. */
  | { kind: 'park'; durationS?: number; ignition?: boolean }
  /**
   * Gear D, follow the speed plan and stop at `toS` (reference point = mid-wheelbase). `stopDecel` (m/s², opt-in):
   * brake for the stop at this firm deceleration instead of the comfort profile.
   */
  | { kind: 'drive'; toS: number; stopDecel?: number }
  /** Stand still on the footbrake in the current gear. */
  | { kind: 'hold'; durationS: number }
  /** Gear R, reverse along the centre line to `toS` at ≤ vMaxKmh. */
  | { kind: 'reverse'; toS: number; vMaxKmh: number };

export interface ScriptContext {
  features: readonly RoadFeature[];
  /** Sim time at which the front axle first reaches arc length s (null if never). */
  frontAxleReaches(s: number): number | null;
  /** First sim time at or after `afterS` that the brake line pressure exceeds `bar` (null if never). */
  brakeAbove?(bar: number, afterS?: number): number | null;
  /** First sim time at or after `afterS` that `gear` is engaged (null if never). */
  gearEngaged?(gear: Gear, afterS?: number): number | null;
}

export interface ScenarioDef {
  info: ScenarioInfo;
  seed: number;
  track: TrackModel;
  startS: number;
  phases: MissionPhase[];
  zones: SpeedZone[];
  defaultVKmh: number;
  caps: SpeedCap[];
  /** Comfortable lateral acceleration for curve speed caps, m/s². */
  aLatMax: number;
  ambient: { tAmbC: number; night: boolean };
  soc0: number;
  scriptedFaults?: (ctx: ScriptContext) => FaultSpec[];
}

export const SCENARIOS: readonly ScenarioInfo[] = [
  {
    id: 'city-breakers',
    title: 'City run with speed breakers',
    description:
      'MIDC part-1-like urban drive (holds at 15 / 32 / 50 km/h): 4 Indian speed breakers, 3 IRC:99 humps, a one-sided pothole, a rumble strip, 2 stops and indicated turns. Fault-free baseline: no alarms expected.',
    durationS: 265,
  },
  {
    id: 'park-reverse',
    title: 'Reverse into a parking bay',
    description:
      'Parked with lamps on, drive slowly down the aisle over a hump, stop, select R and reverse into bay P7 at ≤ 5 km/h with large steering, select P and switch off. PARKED → DRIVING → STOPPED → REVERSING → PARKED.',
    durationS: 120,
  },
  {
    id: 'stop-go',
    title: 'Stop-and-go traffic',
    description:
      '0–25 km/h urban queue with many stops, creeping and two indicated turns. Exercises low-speed wheel-speed gating and drive-mode hysteresis; no alarms expected.',
    durationS: 210,
  },
  {
    id: 'ws-fl-dropout',
    title: 'Wheel-speed FL dropout at a breaker',
    description:
      'The city run with a scripted fault: wheel speed FL reads 0 from 0.2 s before the 2nd speed breaker, for 8 s. The solid FL wheel freezes; the twin isolates the sensor (ABS amber) and substitutes a virtual value.',
    durationS: 265,
  },
  {
    id: 'hard-brake',
    title: 'Firm stop at 60 km/h',
    description:
      'Straight test lane: a gentle stop from 30 km/h, then 60 km/h and a firm ≈ 6 m/s² (0.6 g) stop 2 m short of a soft target, which the radar tracks and the front parking sensors range. The body dives > 1°. Fault-free: no alarms expected.',
    durationS: 120,
  },
  {
    id: 'imu-stuck-hard-brake',
    title: 'IMU stuck in a firm stop',
    description:
      'The firm-stop run with a scripted fault: the whole IMU freezes once the brake line passes 30 bar, for 10 s. The solid body, posed from the frozen IMU, keeps tipping on its frozen pitch rate and never rebounds; the twin’s force balance (brake pressure, motor torque) says the car is braking at 0.6 g, so the IMU alarms within a fraction of a second (ESC amber, virtual value).',
    durationS: 120,
  },
  {
    id: 'uss-blocked-reverse',
    title: 'Blocked parking sensor while reversing',
    description:
      'Reverse into bay P7 with rear ultrasonic sensor 2 blocked: it reads “no echo” (max range) from the moment R is selected. As the back wall comes into range its neighbours see it and the gap is kinematically consistent with the reversing speed, so sensor 2 is isolated (PARK amber).',
    durationS: 120,
  },
  {
    id: 'coolant-flow-sensor',
    title: 'Coolant flow sensor reads negative',
    description:
      'A hot-afternoon city run (41 °C): the battery pump runs near full duty. At 60 s the flow meter starts reading about −4 L/min — impossible for a running pump. Pump curve, coolant inlet and module temperatures all say the flow is real, so the twin diagnoses a SENSOR fault (B° amber).',
    durationS: 265,
  },
  {
    id: 'ride-height-stuck',
    title: 'Ride-height sensor FL frozen',
    description:
      'The city run with the front-left ride-height sensor frozen from 1.5 s before speed breaker #1, for 20 s. When the breaker arrives the IMU and the other three corners respond as the ride model predicts while FL stays flat, so the twin isolates it (SUSP amber).',
    durationS: 265,
  },
];

export function scenarioInfo(id: string): ScenarioInfo {
  const info = SCENARIOS.find((s) => s.id === id);
  if (!info) throw new Error(`Unknown scenario '${id}'. Known: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  return info;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

function breaker(rng: Rng, s: number, n: number): RoadFeature {
  const height = r2(rng.uniform(0.13, 0.25));
  const length = r2(rng.uniform(0.9, 1.8));
  return { kind: 'breaker', s, length, height, side: 'both', label: `Speed breaker #${n} · ${Math.round(height * 100)} cm` };
}

/** IRC:99 circular hump: H = 0.10 m; chord 3.0 / 4.0 / 6.5 m for 20 / 30 / 40 km/h design speeds. */
function hump(s: number, chord: number, n: number): RoadFeature {
  return { kind: 'hump', s, length: chord, height: 0.1, side: 'both', label: `Hump #${n} (IRC:99) · ${chord.toFixed(1)} m` };
}

/** Driver crossing speed for a feature (km/h), or null when drivers do not slow for it. */
function crossingSpeed(f: RoadFeature, rng: Rng): number | null {
  if (f.kind === 'breaker') return r2(rng.uniform(10, 14));
  if (f.kind === 'hump') return f.length < 3.5 ? 20 : 25;
  return null;
}

function capsFor(features: readonly RoadFeature[], rng: Rng): SpeedCap[] {
  const half = VEHICLE.wheelbase / 2;
  const caps: SpeedCap[] = [];
  for (const f of features) {
    const v = crossingSpeed(f, rng);
    // Hold the crossing speed from before the front axle arrives until the rear axle has cleared it.
    if (v !== null) caps.push({ s0: f.s - half - 4, s1: f.s + f.length + half + 2, vKmh: v });
  }
  return caps;
}

/**
 * Map-known roadside radar landmarks (posts, signs, pillars) every `gap` metres, mostly alternating sides,
 * 0.8–3 m beyond the road edge. Drawn from their own named stream: the route's own draws are unchanged.
 */
function roadside(track: TrackModel, rng: Rng, from: number, to: number, gap: [number, number], kinds: LandmarkGeometry['kind'][]): LandmarkGeometry[] {
  const out: LandmarkGeometry[] = [];
  let side = rng.next() < 0.5 ? 1 : -1;
  for (let s = from + rng.uniform(0, gap[0]); s < to; s += rng.uniform(gap[0], gap[1])) {
    const lat = side * (ROAD_HALF_WIDTH + rng.uniform(0.8, 3.0));
    const p = track.poseAt(s);
    out.push({ x: p.x + Math.cos(p.yaw) * lat, z: p.z - Math.sin(p.yaw) * lat, kind: rng.pick(kinds) });
    if (rng.next() < 0.7) side = -side;
  }
  return out;
}

/** An upright obstacle box on the route: `s` (centre) and `lat` (+ = left) in track coordinates, aligned with it. */
function boxAt(
  track: TrackModel,
  o: { id: string; kind: ObstacleGeometry['kind']; label: string; s: number; lat: number; width: number; depth: number; height: number },
): ObstacleGeometry {
  const p = track.poseAt(o.s);
  return {
    id: o.id,
    kind: o.kind,
    label: o.label,
    x: p.x + Math.cos(p.yaw) * o.lat,
    z: p.z - Math.sin(p.yaw) * o.lat,
    yaw: p.yaw,
    width: o.width,
    depth: o.depth,
    height: o.height,
  };
}

const at2 = (t: number) => Math.round(t * 100) / 100;

interface CityOpts {
  /** ws-fl-dropout: wheel speed FL reads 0 from 0.2 s before breaker #2, for 8 s. */
  dropout?: boolean;
  /** ride-height-stuck: ride height FL frozen from 1.5 s before breaker #1, for 20 s. */
  rideStuck?: boolean;
  /** coolant-flow-sensor: a hot afternoon; from 60 s the flow meter reads ≈ 17 L/min low (negative). */
  coolant?: boolean;
}

function cityBreakers(seed: number, info: ScenarioInfo, opts: CityOpts = {}): ScenarioDef {
  const rng = rngStream(seed, 'scenario:city');
  const segs: RouteSeg[] = [
    { type: 'straight', length: 155 },
    { type: 'arc', radius: 15, angleDeg: 90, ease: 6 },
    { type: 'straight', length: 340 },
    { type: 'arc', radius: 20, angleDeg: -90, ease: 7 },
    { type: 'straight', length: 600 },
    { type: 'arc', radius: 80, angleDeg: 45, ease: 10 },
    { type: 'straight', length: 380 },
  ];
  const j = (s: number, d: number) => r2(s + rng.uniform(-d, d));
  const potholeSide = rng.next() < 0.5 ? 'left' : 'right';
  const potholeDepth = r2(rng.uniform(0.05, 0.15));
  const rumbleH = Math.round(rng.uniform(0.02, 0.03) * 1000) / 1000;
  const features: RoadFeature[] = [
    breaker(rng, j(80, 6), 1),
    hump(j(265, 8), rng.pick([3.0, 4.0]), 1),
    breaker(rng, j(385, 8), 2),
    {
      kind: 'pothole',
      s: j(455, 8),
      length: r2(rng.uniform(0.6, 1.1)),
      height: -potholeDepth,
      side: potholeSide,
      label: `Pothole (${potholeSide} wheel track) · ${Math.round(potholeDepth * 100)} cm`,
    },
    { kind: 'rumble', s: j(690, 10), length: 3.0, height: rumbleH, side: 'both', label: `Rumble strip · ${Math.round(rumbleH * 1000)} mm` },
    hump(j(880, 10), 6.5, 2),
    breaker(rng, j(1040, 10), 3),
    breaker(rng, j(1330, 10), 4),
    hump(j(1480, 10), 4.0, 3),
  ];
  const track = buildTrack(segs, features);
  track.geometry.landmarks = roadside(track, rngStream(seed, 'scenario:city:landmarks'), 10, track.length - 5, [22, 48], ['post', 'sign']);
  const def: ScenarioDef = {
    info,
    seed,
    track,
    startS: 8,
    phases: [
      { kind: 'park', durationS: 3 },
      { kind: 'drive', toS: 150 },
      { kind: 'hold', durationS: r2(rng.uniform(3.5, 5)) },
      { kind: 'drive', toS: 1150 },
      { kind: 'hold', durationS: r2(rng.uniform(4, 6)) },
      { kind: 'drive', toS: 1595 },
      { kind: 'park' },
    ],
    zones: [
      { s0: 0, s1: 152, vKmh: 15 },
      { s0: 152, s1: 530, vKmh: 32 },
      { s0: 530, s1: 1152, vKmh: 50 },
      { s0: 1152, s1: 2000, vKmh: 35 },
    ],
    defaultVKmh: 50,
    caps: capsFor(track.geometry.features, rngStream(seed, 'scenario:city:caps')),
    aLatMax: 2.5,
    // the coolant run is a hot afternoon (pump near full duty, low beams off); the rest a warm night
    ambient: opts.coolant ? { tAmbC: 41, night: false } : { tAmbC: 31, night: true },
    soc0: 0.78,
  };
  if (opts.dropout) {
    def.scriptedFaults = (ctx) => {
      const second = ctx.features.filter((f) => f.kind === 'breaker')[1];
      const tHit = second ? ctx.frontAxleReaches(second.s) : null;
      if (tHit === null) return [];
      return [
        {
          id: 'scn-ws-fl-dropout',
          target: 'ws.fl',
          kind: 'zero',
          atS: Math.round((tHit - 0.2) * 100) / 100,
          durationS: 8,
          params: { note: 'scripted: 0.2 s before speed breaker #2' },
        },
      ];
    };
  } else if (opts.rideStuck) {
    def.scriptedFaults = (ctx) => {
      const first = ctx.features.filter((f) => f.kind === 'breaker')[0];
      const tHit = first ? ctx.frontAxleReaches(first.s) : null;
      if (tHit === null) return [];
      return [{ id: 'scn-rh-fl-stuck', target: 'rh.fl', kind: 'stuck', atS: at2(tHit - 1.5), durationS: 20, params: { note: 'scripted: 1.5 s before speed breaker #1' } }];
    };
  } else if (opts.coolant) {
    def.scriptedFaults = () => [
      { id: 'scn-cool-flow', target: 'cool.flow', kind: 'bias', atS: 60, params: { value: -17, note: 'scripted: the flow meter reads about 17 L/min low' } },
    ];
  }
  return def;
}

function parkReverse(seed: number, info: ScenarioInfo, blockedUss = false): ScenarioDef {
  const rng = rngStream(seed, 'scenario:park');
  const segs: RouteSeg[] = [
    { type: 'straight', length: 6 },
    { type: 'arc', radius: 5.5, angleDeg: 90, ease: 2 },
    { type: 'straight', length: 70 },
  ];
  const aisleHump = hump(r2(40 + rng.uniform(-2, 2)), 3.0, 1);
  const features: RoadFeature[] = [{ kind: 'bay', s: 0, length: 6, height: 0, side: 'both', label: 'Parking bay P7' }, aisleHump];
  const track = buildTrack(segs, features);
  // the bay's back wall (its face on s = 0) and the car park's pillars along the aisle
  track.geometry.obstacles = [boxAt(track, { id: 'wall-p7', kind: 'wall', label: 'Back wall · bay P7', s: -0.1, lat: 0, width: 4.2, depth: 0.2, height: 1.2 })];
  track.geometry.landmarks = roadside(track, rngStream(seed, 'scenario:park:landmarks'), 12, track.length - 4, [7.2, 8.4], ['post']);
  const half = VEHICLE.wheelbase / 2;
  const def: ScenarioDef = {
    info,
    seed,
    track,
    startS: 22,
    phases: [
      { kind: 'park', durationS: r2(rng.uniform(8, 10)) },
      { kind: 'drive', toS: 55 },
      { kind: 'hold', durationS: r2(rng.uniform(3, 4)) },
      { kind: 'reverse', toS: 2.8, vMaxKmh: 5 },
      { kind: 'hold', durationS: 1.5 },
      { kind: 'park', durationS: 8 },
      { kind: 'park', ignition: false },
    ],
    zones: [{ s0: 0, s1: 200, vKmh: 12 }],
    defaultVKmh: 12,
    // Parking-lot hump: crawl over it at 8 km/h (both directions; reversing is capped at 5 km/h anyway).
    caps: [{ s0: aisleHump.s - half - 4, s1: aisleHump.s + aisleHump.length + half + 4, vKmh: 8 }],
    aLatMax: 2.0,
    ambient: { tAmbC: 29, night: true },
    soc0: 0.62,
  };
  if (blockedUss) {
    def.scriptedFaults = (ctx) => {
      const tR = ctx.gearEngaged?.('R') ?? null;
      if (tR === null) return [];
      return [{ id: 'scn-uss-r2-blocked', target: 'uss.r2', kind: 'stuck', atS: at2(tR), params: { value: 4.5, note: 'scripted: blocked, reads no echo (max range) from R' } }];
    };
  }
  return def;
}

function stopGo(seed: number, info: ScenarioInfo): ScenarioDef {
  const rng = rngStream(seed, 'scenario:stopgo');
  const segs: RouteSeg[] = [
    { type: 'straight', length: 80 },
    { type: 'arc', radius: 12, angleDeg: 90, ease: 5 },
    { type: 'straight', length: 150 },
    { type: 'arc', radius: 14, angleDeg: -90, ease: 5 },
    { type: 'straight', length: 150 },
    { type: 'arc', radius: 60, angleDeg: 30, ease: 8 },
    { type: 'straight', length: 120 },
  ];
  const features: RoadFeature[] = [hump(r2(190 + rng.uniform(-6, 6)), 3.0, 1)];
  const track = buildTrack(segs, features);
  track.geometry.landmarks = roadside(track, rngStream(seed, 'scenario:stopgo:landmarks'), 8, track.length - 5, [18, 40], ['post', 'sign']);
  const phases: MissionPhase[] = [{ kind: 'park', durationS: 2 }];
  const zones: SpeedZone[] = [];
  let s = 6;
  // Queue pattern: short creeps and longer 15–25 km/h runs, each ending in a stop of 1.5–7 s.
  // The time budget keeps every seed inside the scenario duration.
  let budget = info.durationS - 40;
  while (budget > 0) {
    const creep = rng.next() < 0.3;
    const d = creep ? rng.uniform(8, 15) : rng.uniform(30, 65);
    const next = s + d;
    if (next > track.length - 25) break;
    const v = creep ? 6 : rng.uniform(15, 25);
    const dwell = Math.min(7, 1.5 + rng.exp(2.5));
    // Mean speed of an accelerate–cruise–brake run is roughly 75 % of the cruise speed (+ launch).
    const estDrive = d / (0.75 * (v / 3.6)) + 2;
    if (estDrive + dwell > budget) break;
    budget -= estDrive + dwell;
    zones.push({ s0: s, s1: next, vKmh: r2(v) });
    phases.push({ kind: 'drive', toS: r2(next) }, { kind: 'hold', durationS: r2(dwell) });
    s = next;
  }
  phases.push({ kind: 'park' });
  return {
    info,
    seed,
    track,
    startS: 6,
    phases,
    zones,
    defaultVKmh: 20,
    caps: capsFor(track.geometry.features, rngStream(seed, 'scenario:stopgo:caps')),
    aLatMax: 2.5,
    ambient: { tAmbC: 33, night: true },
    soc0: 0.55,
  };
}

/** Where the firm stop ends (mid-wheelbase), m along the test lane. */
export const HARD_BRAKE_STOP_S = 560;

/**
 * Straight test lane: a gentle comfort stop from 30 km/h, then 60 km/h and a firm (≈ 6 m/s²) stop short of a
 * soft target, hold, back away 10 m, park and switch off.
 */
function hardBrake(seed: number, info: ScenarioInfo, imuStuck = false): ScenarioDef {
  const rng = rngStream(seed, 'scenario:hardbrake');
  const track = buildTrack([{ type: 'straight', length: 700 }], []);
  const sStop = HARD_BRAKE_STOP_S;
  const gap = r2(rng.uniform(1.8, 2.4)); // front bumper → target, once stopped
  const depth = 0.6;
  // the firm stop halts ≈ 0.55 m before its plan point (inside the driver's 0.6 m stop tolerance)
  const sHalt = sStop - 0.55;
  track.geometry.obstacles = [
    boxAt(track, { id: 'soft-target', kind: 'target', label: 'Soft target', s: sHalt + VEHICLE.length / 2 + gap + depth / 2, lat: 0, width: 1.8, depth, height: 1.4 }),
  ];
  track.geometry.landmarks = roadside(track, rngStream(seed, 'scenario:hardbrake:landmarks'), 10, track.length - 5, [25, 45], ['post', 'sign']);
  const def: ScenarioDef = {
    info,
    seed,
    track,
    startS: 8,
    phases: [
      { kind: 'park', durationS: 3 },
      { kind: 'drive', toS: 150 },
      { kind: 'hold', durationS: r2(rng.uniform(2.5, 3.5)) },
      { kind: 'drive', toS: sStop, stopDecel: 6 },
      { kind: 'hold', durationS: 4 },
      { kind: 'reverse', toS: sStop - 10, vMaxKmh: 5 },
      { kind: 'hold', durationS: 1.5 },
      { kind: 'park', durationS: 6 },
      { kind: 'park', ignition: false },
    ],
    zones: [
      { s0: 0, s1: 152, vKmh: 30 },
      { s0: 152, s1: 2000, vKmh: 60 },
    ],
    defaultVKmh: 60,
    caps: [],
    aLatMax: 2.5,
    ambient: { tAmbC: 30, night: true },
    soc0: 0.7,
  };
  if (imuStuck) {
    def.scriptedFaults = (ctx) => {
      const t = ctx.brakeAbove?.(30) ?? null;
      if (t === null) return [];
      return [{ id: 'scn-imu-stuck', target: 'imu', kind: 'stuck', atS: at2(t), durationS: 10, params: { note: 'scripted: the whole IMU freezes once the brake line passes 30 bar' } }];
    };
  }
  return def;
}

/** Build the full (deterministic) definition of a scenario. */
export function buildScenario(id: string, seed: number): ScenarioDef {
  const info = scenarioInfo(id);
  switch (id) {
    case 'city-breakers':
      return cityBreakers(seed, info);
    case 'ws-fl-dropout':
      return cityBreakers(seed, info, { dropout: true });
    case 'park-reverse':
      return parkReverse(seed, info);
    case 'stop-go':
      return stopGo(seed, info);
    case 'hard-brake':
      return hardBrake(seed, info);
    case 'imu-stuck-hard-brake':
      return hardBrake(seed, info, true);
    case 'uss-blocked-reverse':
      return parkReverse(seed, info, true);
    case 'coolant-flow-sensor':
      return cityBreakers(seed, info, { coolant: true });
    case 'ride-height-stuck':
      return cityBreakers(seed, info, { rideStuck: true });
    default:
      throw new Error(`Unknown scenario '${id}'`);
  }
}
