/**
 * ecosystem.highway-detour: a crash closes the NH75 between two junctions; traffic diverts over the pass road
 * (+60 km, +800 m climb). The cloud re-checks every diverted vehicle's energy to its planned charging site and
 * re-plans: keep the plan, eco advice, a top-up before the pass, or a charge at the Nandi Hills station.
 * Pure functions of (RngSource, seed).
 */
import type { FleetFrame, FleetMap, FleetStatus, FleetTrack, FleetVehicle, FleetVehicleState } from '@/story/contracts';
import { CHARGED_SOC, KWH_PER_KM, KWH_PER_M_CLIMB, PACK_KWH, QUEUE_STEP_MIN, RESERVE_SOC, SOC_PER_CHARGE_MIN } from './constants';
import { pointAlong, polyLength, r2, r3, yAt, type Pt } from './path';
import { fleetIds, focusVehicleId, type RngSource } from './rng';
import { pct } from './text';

export const DETOUR_STORY_ID = 'ecosystem.highway-detour';
export const DETOUR_DURATION_S = 240;
/** 1 story second = 20 s of fleet time (the story covers 80 min). */
export const DETOUR_TIME_SCALE = 20;
export const DETOUR_FRAME_STEP_S = 6;
export const DETOUR_T = { crash: 12, assess: 24, plan: 36 } as const;

/** Detour geometry and energy (synthetic). */
export const PASS_KM = 100;
export const PASS_CLIMB_M = 800;
/** the NH75 section the pass replaces, km */
export const CLOSED_KM = 40;
export const PASS_KMH = 60;
export const HIGHWAY_KMH = 110;
export const ECO_KMH = 90;
/** eco advice (90 km/h, climate in eco mode) cuts distance-related consumption by 12 %; the climb energy stays */
export const ECO_FACTOR = 0.88;
/** arrival margin a plan must keep at the planned site (0–1) */
export const PLAN_SOC = 0.1;
/** charge to the energy needed for the rest of the trip plus this margin (0–1) */
export const TOP_UP_MARGIN = 0.15;

export const PASS_ENERGY_KWH = PASS_KM * KWH_PER_KM.mountain + PASS_CLIMB_M * KWH_PER_M_CLIMB; // 19.76
export const EXTRA_KWH = PASS_ENERGY_KWH - CLOSED_KM * KWH_PER_KM.highway; // 12.96

/** Real roads, from OpenStreetMap (OSRM route), projected on the km plane centred on Bengaluru: NH75 Bellur Cross →
 *  Nelamangala → Bengaluru → Hoskote → Kolar → Mulbagal, and the detour north over Doddaballapur → Nandi Hills → Devanahalli. */
export const DETOUR_HIGHWAY: readonly Pt[] = [
  [0, 50.8],
  [2, 50.17],
  [4, 50.25],
  [6, 50.92],
  [8, 51.0],
  [10, 50.95],
  [12, 50.75],
  [14, 50.12],
  [16, 49.86],
  [18, 49.08],
  [20, 49.09],
  [22, 48.2],
  [24, 47.62],
  [26, 47.17],
  [28, 47.27],
  [30, 46.61],
  [32, 46.61],
  [34, 46.27],
  [36, 46.29],
  [38, 45.82],
  [40, 43.9],
  [42, 43.87],
  [44, 43.52],
  [46, 42.8],
  [48, 42.19],
  [50, 42.03],
  [52, 41.01],
  [54, 39.79],
  [56, 38.88],
  [58, 38.43],
  [60, 38.76],
  [62, 39.34],
  [64, 39.78],
  [66, 39.75],
  [68, 39.99],
  [70, 39.51],
  [72, 40.14],
  [74, 39.59],
  [76, 37.57],
  [78, 35.89],
  [80, 37.31],
  [82, 38.18],
  [84, 39.2],
  [86, 40.32],
  [88, 40.93],
  [90, 41.67],
  [92, 42.59],
  [94, 43.6],
  [96, 42.02],
  [98, 41.61],
  [100, 42.21],
  [102, 42.18],
  [104, 43.58],
  [106, 44.48],
  [108, 45.53],
  [110, 45.79],
  [112, 44.91],
  [114, 43.76],
  [116, 42.4],
  [118, 41.01],
  [120, 39.42],
  [122, 39.21],
  [124, 37.84],
  [126, 36.98],
  [128, 36.16],
  [130, 35.14],
  [132, 33.58],
  [134, 32.86],
  [136, 32.29],
  [138, 32.06],
  [140, 32.4],
  [142, 32.23],
  [144, 32.69],
  [146, 31.97],
  [148, 32.55],
  [150, 33.09],
  [152, 33.43],
  [154, 33.58],
  [156, 33.07],
  [158, 32.23],
  [160, 33.61],
  [162, 32.22],
  [164, 31.93],
  [166, 31.64],
  [168, 31.36],
  [170, 30.88],
  [172, 30.6],
  [174, 30.66],
  [176, 30.34],
  [178, 29.98],
  [180, 29.8],
  [182, 29.55],
  [184, 29.34],
  [186, 29.05],
  [188, 27.93],
  [190, 26.31],
  [192, 25.48],
  [194, 24.83],
  [196, 24.82],
  [198, 24.61],
  [200, 24.9],
];
export const PASS_ROAD: readonly Pt[] = [
  [84, 39.2],
  [83.96, 37.28],
  [83.78, 36.03],
  [83.67, 34.83],
  [84.89, 34.99],
  [85.88, 34.29],
  [85.55, 33.06],
  [84.74, 32.18],
  [84.5, 30.98],
  [84.14, 29.64],
  [84.43, 28.31],
  [84.56, 26.99],
  [84.75, 25.72],
  [85.08, 24.56],
  [84.73, 23.34],
  [85.67, 22.54],
  [86.8, 21.9],
  [87.74, 21.14],
  [88.18, 19.59],
  [88.61, 18.13],
  [89.7, 17.18],
  [90.75, 16.6],
  [91.95, 16.18],
  [93.12, 15.79],
  [93.41, 14.6],
  [93.92, 13.5],
  [94.36, 12.37],
  [95.53, 11.85],
  [96.64, 11.39],
  [98.05, 11.13],
  [99.26, 10.98],
  [100.49, 10.48],
  [101.77, 9.6],
  [103.21, 8.47],
  [104.33, 7.73],
  [105.43, 7.23],
  [106.64, 7.18],
  [107.84, 7.09],
  [109.07, 6.8],
  [109.73, 5.79],
  [109.07, 6.8],
  [107.84, 7.09],
  [106.64, 7.18],
  [107.63, 8.25],
  [108.83, 8.5],
  [110.04, 8.62],
  [110.35, 9.85],
  [110.73, 11.22],
  [111.18, 12.74],
  [111.63, 14.0],
  [112.12, 15.16],
  [112.81, 16.16],
  [113.51, 17.19],
  [113.33, 18.4],
  [112.78, 19.47],
  [113.79, 20.2],
  [114.54, 21.16],
  [115.55, 21.96],
  [116.77, 22.49],
  [117.49, 23.48],
  [118.58, 24.05],
  [119.6, 24.78],
  [120.41, 25.94],
  [120.81, 27.15],
  [121.26, 28.27],
  [121.94, 29.63],
  [122.48, 30.7],
  [123.06, 31.85],
  [123.74, 32.89],
  [124.17, 34.06],
  [124.49, 35.49],
  [124.68, 36.89],
  [124, 37.84],
];
const PASS_DRAWN_KM = polyLength(PASS_ROAD);
export const J_WEST_X = 84;
export const J_EAST_X = 124;
export const CRASH_X = 104;

export interface DetourSite {
  id: string;
  label: string;
  /** map position */
  x: number;
  y: number;
  stalls: number;
  freeAtPlan: number;
}
export const DETOUR_SITES: readonly DetourSite[] = [
  { id: 'ch-westford', label: 'Bellur Cross', x: 10, y: yAt(DETOUR_HIGHWAY, 10), stalls: 8, freeAtPlan: 4 },
  { id: 'ch-lakeview', label: 'Nelamangala', x: 72, y: yAt(DETOUR_HIGHWAY, 72), stalls: 6, freeAtPlan: 4 },
  { id: 'ch-summit', label: 'Nandi Hills station', x: 105.9, y: 7.2, stalls: 3, freeAtPlan: 3 },
  { id: 'ch-ridgeway', label: 'Narasapura', x: 136, y: yAt(DETOUR_HIGHWAY, 136), stalls: 6, freeAtPlan: 4 },
  { id: 'ch-eastbury', label: 'Mulbagal', x: 190, y: yAt(DETOUR_HIGHWAY, 190), stalls: 8, freeAtPlan: 4 },
];
const SITE = new Map(DETOUR_SITES.map((c) => [c.id, c] as const));
export const detourSite = (id: string): DetourSite => SITE.get(id)!;

export function detourMap(): FleetMap {
  const west = DETOUR_HIGHWAY.filter((p) => p[0] <= J_WEST_X);
  const closed = DETOUR_HIGHWAY.filter((p) => p[0] >= J_WEST_X && p[0] <= J_EAST_X);
  const east = DETOUR_HIGHWAY.filter((p) => p[0] >= J_EAST_X);
  return {
    widthKm: 200,
    heightKm: 100,
    basemap: 'streets',
    roads: [
      { id: 'road-a2-west', label: 'NH75', kind: 'highway', points: west },
      { id: 'road-a2-closed', label: 'NH75', kind: 'highway', points: closed },
      { id: 'road-a2-east', label: 'NH75', kind: 'highway', points: east },
      { id: 'road-pass', label: 'Nandi Hills detour: +60 km, +800 m climb', kind: 'mountain', points: PASS_ROAD },
    ],
    sites: [
      ...DETOUR_SITES.map((c) => ({ id: c.id, kind: 'charger' as const, label: c.label, x: c.x, y: c.y, capacity: c.stalls })),
      { id: 'inc-a2', kind: 'incident' as const, label: 'NH75 crash site', x: CRASH_X, y: yAt(DETOUR_HIGHWAY, CRASH_X) },
    ],
  };
}

// ───────────────────────────── route coordinate ─────────────────────────────
//
// Each direction has a 1D route coordinate u (km): the NH75 up to its junction, then the pass (PASS_KM), then the
// NH75 again. Eastbound: u = x up to J_WEST_X (u = 84). Westbound: u = 200 − x up to J_EAST_X (u = 76).

export type Dir = 1 | -1;
export interface DetourSide {
  dir: Dir;
  /** u of the junction where the pass starts */
  junctionU: number;
  /** the corridor site before the pass, and the site every vehicle planned after it */
  topUp: string;
  planned: string;
}
export const SIDES: Readonly<Record<'east' | 'west', DetourSide>> = {
  east: { dir: 1, junctionU: J_WEST_X, topUp: 'ch-lakeview', planned: 'ch-ridgeway' },
  west: { dir: -1, junctionU: 200 - J_EAST_X, topUp: 'ch-ridgeway', planned: 'ch-lakeview' },
};
const sideOf = (dir: Dir) => (dir === 1 ? SIDES.east : SIDES.west);

/** u of a corridor point (map x) for a direction; points beyond the pass are counted after it. */
export function uOfX(dir: Dir, x: number): number {
  const side = sideOf(dir);
  const before = dir === 1 ? x : 200 - x;
  if (before <= side.junctionU) return before;
  const after = dir === 1 ? x - J_EAST_X : J_WEST_X - x;
  return side.junctionU + PASS_KM + after;
}
export const summitU = (dir: Dir): number => sideOf(dir).junctionU + PASS_KM / 2;
export const siteU = (dir: Dir, id: string): number => (id === 'ch-summit' ? summitU(dir) : uOfX(dir, detourSite(id).x));

/** Map position (km) at route coordinate u; `lane` offsets the NH75 lanes. */
export function pointAtU(dir: Dir, u: number): [number, number] {
  const j = sideOf(dir).junctionU;
  const lane = dir === 1 ? 1.2 : -1.2;
  if (u <= j) {
    const x = dir === 1 ? u : 200 - u;
    return [x, yAt(DETOUR_HIGHWAY, x) + lane];
  }
  if (u <= j + PASS_KM) {
    const f = (u - j) / PASS_KM;
    return pointAlong(PASS_ROAD, (dir === 1 ? f : 1 - f) * PASS_DRAWN_KM);
  }
  const after = u - j - PASS_KM;
  const x = dir === 1 ? J_EAST_X + after : J_WEST_X - after;
  return [x, yAt(DETOUR_HIGHWAY, x) + lane];
}

/** kWh per km at u (eco = advice followed). */
export function kwhPerKmAt(dir: Dir, u: number, eco: boolean): number {
  const j = sideOf(dir).junctionU;
  const f = eco ? ECO_FACTOR : 1;
  if (u <= j || u > j + PASS_KM) return KWH_PER_KM.highway * f;
  const climb = u <= j + PASS_KM / 2 ? (PASS_CLIMB_M * KWH_PER_M_CLIMB) / (PASS_KM / 2) : 0;
  return KWH_PER_KM.mountain * f + climb;
}
export const kmhAt = (dir: Dir, u: number, eco: boolean): number => {
  const j = sideOf(dir).junctionU;
  return u > j && u <= j + PASS_KM ? PASS_KMH : eco ? ECO_KMH : HIGHWAY_KMH;
};

/** Energy from u0 to u1 (kWh), integrated in 0.5 km steps (exact for the piecewise-constant rates used here). */
export function energyKwh(dir: Dir, u0: number, u1: number, eco: boolean): number {
  let e = 0;
  for (let u = u0; u < u1 - 1e-9; ) {
    const step = Math.min(0.5, u1 - u);
    e += step * kwhPerKmAt(dir, u + step / 2, eco);
    u += step;
  }
  return e;
}

// ───────────────────────────── energy check and re-plan (pure) ─────────────────────────────

export type DetourAction = 'keep' | 'eco' | 'top-up' | 'summit' | 'none';
export interface DetourPlanInput {
  index: number;
  id: string;
  dir: Dir;
  u: number;
  soc: number;
  planned: string;
}
export interface DetourDecision {
  index: number;
  id: string;
  rank: number;
  /** arrival at the planned site via the pass at the current speed (0–1; may be negative) */
  arrivalNow: number;
  /** the same with eco advice */
  arrivalEco: number;
  action: DetourAction;
  /** charging site for top-up and summit */
  siteId: string | null;
  /** charge to this state of charge (0–1) */
  targetSoc: number;
  waitMin: number;
}
export interface DetourPlan {
  decisions: readonly DetourDecision[];
  cannotReach: number;
  eco: number;
  stops: number;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * For every diverted vehicle, in order of arrival margin (lowest first, then id): keep the plan if it reaches the
 * planned site with PLAN_SOC; else eco advice if that is enough; else top up at the corridor site before the pass
 * (if it is ahead, reachable with RESERVE_SOC and has a free stall); else charge at the Nandi Hills station (reachable
 * with RESERVE_SOC; queue when full); else top up with a queue. A charging stop charges to the energy for the rest
 * of the trip plus TOP_UP_MARGIN (at most CHARGED_SOC).
 */
export function planDetour(inputs: readonly DetourPlanInput[]): DetourPlan {
  const rows = inputs.map((v) => {
    const pu = siteU(v.dir, v.planned);
    return { v, pu, now: v.soc - energyKwh(v.dir, v.u, pu, false) / PACK_KWH, eco: v.soc - energyKwh(v.dir, v.u, pu, true) / PACK_KWH };
  });
  rows.sort((a, b) => a.now - b.now || byId(a.v, b.v));
  const taken = new Map<string, number>();
  const wait = (id: string) => {
    const k = taken.get(id) ?? 0;
    const free = detourSite(id).freeAtPlan;
    return k < free ? 0 : QUEUE_STEP_MIN * (k - free + 1);
  };
  const decisions = rows.map(({ v, pu, now, eco }, i): DetourDecision => {
    const base = { index: v.index, id: v.id, rank: i + 1, arrivalNow: now, arrivalEco: eco };
    if (now >= PLAN_SOC) return { ...base, action: 'keep', siteId: null, targetSoc: v.soc, waitMin: 0 };
    if (eco >= PLAN_SOC) return { ...base, action: 'eco', siteId: null, targetSoc: v.soc, waitMin: 0 };
    const side = sideOf(v.dir);
    const tu = siteU(v.dir, side.topUp);
    const su = summitU(v.dir);
    const topOk = tu > v.u && v.soc - energyKwh(v.dir, v.u, tu, false) / PACK_KWH >= RESERVE_SOC;
    const sumOk = v.soc - energyKwh(v.dir, v.u, su, false) / PACK_KWH >= RESERVE_SOC;
    const pick = (siteId: string, at: number, action: DetourAction): DetourDecision => {
      const waitMin = wait(siteId);
      taken.set(siteId, (taken.get(siteId) ?? 0) + 1);
      const targetSoc = Math.min(CHARGED_SOC, energyKwh(v.dir, at, pu, false) / PACK_KWH + TOP_UP_MARGIN);
      return { ...base, action, siteId, targetSoc, waitMin };
    };
    if (topOk && wait(side.topUp) === 0) return pick(side.topUp, tu, 'top-up');
    if (sumOk) return pick('ch-summit', su, 'summit');
    if (topOk) return pick(side.topUp, tu, 'top-up');
    return { ...base, action: 'none', siteId: null, targetSoc: v.soc, waitMin: 0 };
  });
  return {
    decisions,
    cannotReach: decisions.filter((d) => d.arrivalNow < PLAN_SOC).length,
    eco: decisions.filter((d) => d.action === 'eco').length,
    stops: decisions.filter((d) => d.action === 'top-up' || d.action === 'summit').length,
  };
}

// ───────────────────────────── generator and simulation ─────────────────────────────

export type DetourCohort = 'keep' | 'eco' | 'top-up' | 'summit';
export interface DetourVehicleDef {
  index: number;
  id: string;
  dir: Dir;
  cohort: DetourCohort;
  focus: boolean;
  /** route coordinate and state of charge at the plan time */
  uPlan: number;
  socPlan: number;
  planned: string;
}
/** km along the route until the state of charge reaches RESERVE_SOC at full speed. */
export function rangeKmAlong(dir: Dir, u: number, soc: number): number {
  let left = (soc - RESERVE_SOC) * PACK_KWH;
  let km = 0;
  while (left > 0 && km < 600) {
    const e = 0.5 * kwhPerKmAt(dir, u + km + 0.25, false);
    if (e > left) return km + (0.5 * left) / e;
    left -= e;
    km += 0.5;
  }
  return km;
}

export interface DetourScenario {
  track: FleetTrack;
  defs: readonly DetourVehicleDef[];
  plan: DetourPlan;
  focusId: string;
  focus: DetourDecision;
  /** story s when the focus vehicle reaches its charging site (or the story end) */
  focusArriveS: number;
  /** the focus vehicle's range estimate at the plan time along its route (to RESERVE_SOC), km */
  focusRangeKm: number;
  /** km from the focus vehicle to its charging site at the plan time */
  focusSiteKm: number;
  /** the focus vehicle's state of charge on arrival at its charging site (0–1) */
  focusArrivalSoc: number;
  /** story s when the last top-up vehicle finishes charging (DETOUR_DURATION_S if one is still charging) */
  lastTopUpDoneS: number;
}

const hoursPerS = DETOUR_TIME_SCALE / 3600;
const preKm = (t: number) => HIGHWAY_KMH * t * hoursPerS; // km driven before the plan (all at 110 km/h)

export function buildHighwayDetour(rng: RngSource, seed: number): DetourScenario {
  const focusId = focusVehicleId(DETOUR_STORY_ID, seed);
  const ids = fleetIds(rng, 37, focusId);
  const r = rng('fleet');
  const defs: DetourVehicleDef[] = [];
  const add = (cohort: DetourCohort, dir: Dir, uPlan: number, socPlan: number, focus = false) =>
    defs.push({ index: defs.length, id: defs.length === 0 ? focusId : ids[defs.length - 1]!, dir, cohort, focus, uPlan, socPlan, planned: sideOf(dir).planned });
  const need = (dir: Dir, u: number, toU: number, eco: boolean, margin: number) => energyKwh(dir, u, toU, eco) / PACK_KWH + margin;
  const gen = (cohort: DetourCohort, dir: Dir, u: number, w: number, focus = false) => {
    const pu = siteU(dir, sideOf(dir).planned);
    if (cohort === 'keep') add(cohort, dir, u, need(dir, u, pu, false, PLAN_SOC) + 0.03 + w * 0.12, focus);
    else if (cohort === 'eco') {
      const lo = need(dir, u, pu, true, PLAN_SOC);
      const hi = need(dir, u, pu, false, PLAN_SOC);
      add(cohort, dir, u, lo + (0.2 + 0.6 * w) * (hi - lo), focus);
    } else if (cohort === 'top-up') add(cohort, dir, u, need(dir, u, siteU(dir, sideOf(dir).topUp), false, RESERVE_SOC) + 0.04 + w * 0.25, focus);
    else {
      const lo = need(dir, u, summitU(dir), false, RESERVE_SOC);
      const hi = need(dir, u, pu, true, PLAN_SOC);
      add(cohort, dir, u, lo + (0.2 + 0.6 * w) * (hi - lo), focus);
    }
  };
  // u ranges per cohort (km before each side's junction): eastbound junction u = 84, westbound u = 76
  const ranges: Record<DetourCohort, (j: number) => [number, number]> = {
    keep: (j) => [j - 28, j - 4],
    eco: (j) => [j - 40, j - 4],
    'top-up': (j) => [30, j - 18],
    summit: (j) => [j - 10, j - 2],
  };
  gen('summit', 1, 78, 0.45, true);
  const counts: [DetourCohort, number][] = [
    ['keep', 8],
    ['eco', 5],
    ['top-up', 4],
    ['summit', 2],
  ];
  for (const dir of [1, -1] as const) {
    for (const [cohort, n] of counts) {
      const m = dir === 1 && cohort === 'summit' ? n - 1 : n; // the focus vehicle is one eastbound summit vehicle
      const [lo, hi] = ranges[cohort](sideOf(dir).junctionU);
      for (let i = 0; i < m; i++) gen(cohort, dir, r.uniform(lo, hi), r.next());
    }
  }

  const plan = planDetour(defs.map((d) => ({ index: d.index, id: d.id, dir: d.dir, u: d.uPlan, soc: d.socPlan, planned: d.planned })));
  const decisionOf = new Map(plan.decisions.map((d) => [d.index, d] as const));

  // simulate after the plan in 1 s steps; before it every vehicle drives at 110 km/h
  type Sim = { u: number; soc: number; phase: 'drive' | 'queue' | 'charge' | 'done'; until: number; slot: number; arriveS: number | null };
  const slots = new Map<string, number>();
  const doneAt = new Map<number, number>();
  const sims = defs.map<Sim>((d) => ({ u: d.uPlan, soc: d.socPlan, phase: 'drive', until: 0, slot: 0, arriveS: null }));
  const states: FleetVehicleState[][] = [];
  const stateOf = (d: DetourVehicleDef, t: number, sim: Sim): FleetVehicleState => {
    const dec = decisionOf.get(d.index)!;
    const planned = detourSite(d.planned).label;
    if (t < DETOUR_T.plan) {
      const u = d.uPlan - preKm(DETOUR_T.plan - t);
      const soc = d.socPlan + (preKm(DETOUR_T.plan - t) * KWH_PER_KM.highway) / PACK_KWH;
      const [x, y] = pointAtU(d.dir, u);
      let status: FleetStatus = 'ok';
      let note = `Planned stop: ${planned}`;
      if (t >= DETOUR_T.crash) {
        status = t >= DETOUR_T.assess && dec.arrivalNow < PLAN_SOC ? 'critical' : 'watch';
        note = status === 'critical' ? `Cannot reach ${planned} over the pass` : 'NH75 closed: detour over the pass';
      }
      return { x: r2(x), y: r2(y), soc: r3(soc), status, note };
    }
    const site = dec.siteId ? detourSite(dec.siteId) : null;
    if (sim.phase === 'queue' || sim.phase === 'charge') {
      const ang = (sim.slot * Math.PI) / 3;
      const status: FleetStatus = sim.phase === 'queue' ? 'queued' : 'charging';
      return { x: r2(site!.x + 1.6 * Math.cos(ang)), y: r2(site!.y + 1.6 * Math.sin(ang)), soc: r3(sim.soc), status, note: sim.phase === 'queue' ? `At ${site!.label}, waiting for a stall` : `Charging at ${site!.label} to ${pct(dec.targetSoc)}` };
    }
    const [x, y] = pointAtU(d.dir, sim.u);
    if (sim.phase === 'done') return { x: r2(x), y: r2(y), soc: r3(sim.soc), status: 'ok', note: `Charged at ${site!.label}; on to ${planned}` };
    if (dec.action === 'keep') return { x: r2(x), y: r2(y), soc: r3(sim.soc), status: 'ok', note: `Via the pass: reaches ${planned} with ${pct(dec.arrivalNow)}` };
    if (dec.action === 'eco') return { x: r2(x), y: r2(y), soc: r3(sim.soc), status: 'watch', note: `Eco advice: reaches ${planned} with ${pct(dec.arrivalEco)}` };
    return { x: r2(x), y: r2(y), soc: r3(sim.soc), status: 'rerouted', note: `To ${site!.label}: charge to ${pct(dec.targetSoc)}` };
  };

  for (let t = 0; t <= DETOUR_DURATION_S; t++) {
    if (t > DETOUR_T.plan) {
      defs.forEach((d, i) => {
        const sim = sims[i]!;
        const dec = decisionOf.get(d.index)!;
        const eco = dec.action === 'eco';
        if (sim.phase === 'drive') {
          const stopU = dec.siteId ? siteU(d.dir, dec.siteId) : Number.POSITIVE_INFINITY;
          const km = kmhAt(d.dir, sim.u, eco) * hoursPerS; // 1 s step
          const next = Math.min(stopU, sim.u + km);
          sim.soc -= energyKwh(d.dir, sim.u, next, eco) / PACK_KWH;
          sim.u = next;
          if (next >= stopU - 1e-9 && sim.arriveS === null) {
            sim.arriveS = t;
            const k = slots.get(dec.siteId!) ?? 0;
            slots.set(dec.siteId!, k + 1);
            sim.slot = k;
            sim.phase = dec.waitMin > 0 ? 'queue' : 'charge';
            sim.until = t + (dec.waitMin * 60) / DETOUR_TIME_SCALE;
          }
        } else if (sim.phase === 'queue') {
          if (t >= sim.until) sim.phase = 'charge';
        } else if (sim.phase === 'charge') {
          sim.soc = Math.min(dec.targetSoc, sim.soc + DETOUR_TIME_SCALE * (SOC_PER_CHARGE_MIN / 60));
          if (sim.soc >= dec.targetSoc - 1e-9) {
            sim.phase = 'done';
            doneAt.set(d.index, t);
          }
        } else {
          const km = kmhAt(d.dir, sim.u, false) * hoursPerS;
          sim.soc -= energyKwh(d.dir, sim.u, sim.u + km, false) / PACK_KWH;
          sim.u += km;
        }
      });
    }
    if (t % DETOUR_FRAME_STEP_S === 0) states.push(defs.map((d, i) => stateOf(d, t, sims[i]!)));
  }

  const frames: FleetFrame[] = states.map((vehicles, k) => {
    const t = k * DETOUR_FRAME_STEP_S;
    const sites: Record<string, 'online' | 'offline' | 'busy' | 'closed'> = { 'inc-a2': t >= DETOUR_T.crash ? 'closed' : 'online' };
    for (const c of DETOUR_SITES) {
      // busy while re-planned vehicles fill the free stalls or one of them waits for a stall
      const here = vehicles.filter((v, i) => (v.status === 'charging' || v.status === 'queued') && decisionOf.get(i)?.siteId === c.id);
      sites[c.id] = here.some((v) => v.status === 'queued') || (here.length > 0 && here.length >= c.freeAtPlan) ? 'busy' : 'online';
    }
    return { t, vehicles, sites };
  });

  const vehicles: FleetVehicle[] = defs.map((d) =>
    d.focus
      ? { id: d.id, label: 'This vehicle (3D view)', group: d.dir === 1 ? 'Eastbound' : 'Westbound', focus: true }
      : { id: d.id, label: d.id, group: d.dir === 1 ? 'Eastbound' : 'Westbound' },
  );
  const kpi = (cannot: number, eco: number, stops: number, extra: number) => ({ cannotReach: cannot, stranded: 0, newStops: stops, ecoAdvice: eco, extraKwh: Math.round(extra * 10) / 10 });
  const track: FleetTrack = {
    title: `NH75 detour: ${defs.length} vehicles, fleet time ${DETOUR_TIME_SCALE}×`,
    map: detourMap(),
    vehicles,
    frames,
    kpiDefs: [
      { id: 'cannotReach', label: 'Cannot reach', unit: 'vehicles' },
      { id: 'stranded', label: 'Stranded', unit: 'vehicles' },
      { id: 'newStops', label: 'New stops', unit: 'vehicles' },
      { id: 'ecoAdvice', label: 'Eco advice', unit: 'vehicles' },
      { id: 'extraKwh', label: 'Extra energy', unit: 'kWh' },
    ],
    kpis: [
      { t: 0, values: kpi(0, 0, 0, 0) },
      { t: DETOUR_T.crash, values: kpi(0, 0, 0, EXTRA_KWH) },
      { t: DETOUR_T.assess, values: kpi(plan.cannotReach, 0, 0, EXTRA_KWH) },
      { t: DETOUR_T.plan, values: kpi(0, plan.eco, plan.stops, EXTRA_KWH) },
    ],
  };
  const focus = decisionOf.get(0)!;
  const focusSim = sims[0]!;
  return {
    track,
    defs,
    plan,
    focusId,
    focus,
    focusArriveS: focusSim.arriveS ?? DETOUR_DURATION_S,
    focusRangeKm: rangeKmAlong(defs[0]!.dir, defs[0]!.uPlan, defs[0]!.socPlan),
    focusSiteKm: focus.siteId ? siteU(defs[0]!.dir, focus.siteId) - defs[0]!.uPlan : 0,
    focusArrivalSoc: focus.siteId ? defs[0]!.socPlan - energyKwh(defs[0]!.dir, defs[0]!.uPlan, siteU(defs[0]!.dir, focus.siteId), false) / PACK_KWH : defs[0]!.socPlan,
    lastTopUpDoneS: Math.max(...defs.filter((d) => decisionOf.get(d.index)!.action === 'top-up').map((d) => doneAt.get(d.index) ?? DETOUR_DURATION_S)),
  };
}
