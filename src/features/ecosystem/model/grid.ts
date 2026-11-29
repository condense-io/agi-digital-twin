/**
 * ecosystem.grid-offline: the A1 corridor world, the deterministic fleet generator, the re-routing planner and
 * the frame simulation. Pure functions of (RngSource, seed): compose and the Detail panel call the same code.
 */
import type { FleetFrame, FleetMap, FleetStatus, FleetTrack, FleetVehicle, FleetVehicleState } from '@/story/contracts';
import { CHARGED_SOC, COMFORT_SOC, KWH_PER_KM, LOW_SOC, QUEUE_STEP_MIN, RESERVE_SOC, SOC_PER_CHARGE_MIN, socPerKm } from './constants';
import { r2, r3, yAt, type Pt } from './path';
import { fleetIds, focusVehicleId, type RngSource } from './rng';
import { pct, qty } from './text';

export const GRID_STORY_ID = 'ecosystem.grid-offline';
export const GRID_DURATION_S = 240;
/** 1 story second = 15 s of fleet time: the 240 s story covers one hour on the corridor. */
export const GRID_TIME_SCALE = 15;
/** Key frames every 6 s (41 frames); every story beat below is a multiple of 6. */
export const GRID_FRAME_STEP_S = 6;
export const GRID_T = { outage: 36, assess: 48, plan: 60, restore: 192 } as const;
/** Eastbound vehicles are drawn this far south of the centre line, westbound this far north, km. */
export const LANE_KM = 1.2;
/** Grid planner: cost of arriving below COMFORT_SOC, km per unit of state of charge (0.10 short = 10 km). */
export const LOW_ARRIVAL_KM = 100;
const K = socPerKm(KWH_PER_KM.highway); // state of charge per km on the corridor

export interface GridCharger {
  id: string;
  label: string;
  /** where the site meets the A1, km from the west end (= map x) */
  junctionX: number;
  /** access road from the junction, km (0 = on the corridor) */
  spurKm: number;
  side: 'north' | 'south' | null;
  stalls: number;
  /** stalls free for re-routed vehicles when the plan is made */
  freeAtPlan: number;
}

export const GRID_HIGHWAY: readonly Pt[] = [
  [0, 47],
  [30, 44],
  [60, 46],
  [90, 43],
  [120, 45],
  [150, 48],
  [180, 45],
];
export const GRID_HUB = 'ch-hub';
export const GRID_CHARGERS: readonly GridCharger[] = [
  { id: 'ch-west', label: 'West gate', junctionX: 10, spurKm: 0, side: null, stalls: 6, freeAtPlan: 3 },
  { id: 'ch-mill', label: 'Millbrook', junctionX: 48, spurKm: 0, side: null, stalls: 4, freeAtPlan: 2 },
  { id: 'ch-hill', label: 'Hillcrest', junctionX: 78, spurKm: 10, side: 'north', stalls: 4, freeAtPlan: 4 },
  { id: 'ch-hub', label: 'Central hub', junctionX: 92, spurKm: 0, side: null, stalls: 12, freeAtPlan: 0 },
  { id: 'ch-river', label: 'Riverside', junctionX: 106, spurKm: 9, side: 'south', stalls: 4, freeAtPlan: 4 },
  { id: 'ch-ridge', label: 'Ridge', junctionX: 136, spurKm: 0, side: null, stalls: 6, freeAtPlan: 3 },
  { id: 'ch-east', label: 'East gate', junctionX: 170, spurKm: 0, side: null, stalls: 6, freeAtPlan: 3 },
];
const CHARGER = new Map(GRID_CHARGERS.map((c) => [c.id, c] as const));
export const gridCharger = (id: string): GridCharger => CHARGER.get(id)!;

/** The site's position on the map (km). */
export function chargerPoint(c: GridCharger): [number, number] {
  const y = yAt(GRID_HIGHWAY, c.junctionX);
  return [c.junctionX, c.side === 'north' ? y - c.spurKm : c.side === 'south' ? y + c.spurKm : y];
}

export function gridMap(): FleetMap {
  return {
    widthKm: 180,
    heightKm: 90,
    roads: [
      { id: 'road-a1', label: 'A1', kind: 'highway', points: GRID_HIGHWAY },
      ...GRID_CHARGERS.filter((c) => c.spurKm > 0).map((c) => ({
        id: `road-${c.id}`,
        label: `${c.label} access`,
        kind: 'urban' as const,
        points: [[c.junctionX, yAt(GRID_HIGHWAY, c.junctionX)] as const, chargerPoint(c)],
      })),
    ],
    sites: GRID_CHARGERS.map((c) => {
      const [x, y] = chargerPoint(c);
      return { id: c.id, kind: 'charger' as const, label: c.label, x, y, capacity: c.stalls };
    }),
  };
}

// ───────────────────────────── planner (pure) ─────────────────────────────

export type Dir = 1 | -1;
export interface GridPlanInput {
  index: number;
  id: string;
  /** km along the A1 (= map x) */
  x: number;
  dir: Dir;
  /** 0–1 */
  soc: number;
  planned: string | null;
}
export type GridReason = 'only-option' | 'on-route' | 'detour' | 'queue' | 'none';
export interface GridAssignment {
  index: number;
  id: string;
  /** processing order, 1 = most urgent */
  rank: number;
  /** range left beyond the nearest open site the vehicle can reach, km (lower = more urgent) */
  marginKm: number;
  /** null only when no open site is in range (stranded; never happens in the generated fleets) */
  chargerId: string | null;
  /** route length to the site, km */
  km: number;
  /** extra distance compared with the original route (access road there and back), km */
  detourKm: number;
  arrivalSoc: number;
  waitMin: number;
  /** open sites in range */
  options: number;
  reason: GridReason;
}
export interface GridPlan {
  /** indices of vehicles whose planned site is closed */
  affected: readonly number[];
  /** indices of vehicles that would run below the reserve on their current plan */
  atRisk: readonly number[];
  /** in processing order */
  assignments: readonly GridAssignment[];
  meanDetourKm: number;
  meanWaitMin: number;
  /** the same vehicles if every driver picked the nearest open site in range */
  uncoordinatedWaitMin: number;
}

/** Route km from x (heading dir) to a site, or null when the site's junction is behind the vehicle. */
export function routeKm(x: number, dir: Dir, c: GridCharger): number | null {
  const ahead = (c.junctionX - x) * dir;
  return ahead < 0 ? null : ahead + c.spurKm;
}
export const arrivalSoc = (soc: number, km: number): number => soc - km * K;

/** km a vehicle drives on its current plan: to the planned site and, if that is closed, back to the A1 and on to the nearest open site ahead. */
export function currentPlanKm(v: GridPlanInput, isOpen: (id: string) => boolean): number | null {
  if (!v.planned) return null;
  const p = gridCharger(v.planned);
  const toP = routeKm(v.x, v.dir, p);
  if (toP === null) return null;
  if (isOpen(p.id)) return toP;
  let next: number | null = null;
  for (const c of GRID_CHARGERS) {
    if (!isOpen(c.id)) continue;
    const ahead = (c.junctionX - p.junctionX) * v.dir;
    if (ahead <= 0) continue;
    const km = ahead + c.spurKm;
    if (next === null || km < next) next = km;
  }
  return next === null ? null : toP + p.spurKm + next;
}

export function isAtRisk(v: GridPlanInput, isOpen: (id: string) => boolean): boolean {
  if (!v.planned) return false;
  const km = currentPlanKm(v, isOpen);
  return km === null || arrivalSoc(v.soc, km) < RESERVE_SOC;
}

export function marginKm(v: GridPlanInput, isOpen: (id: string) => boolean): number {
  const range = (v.soc - RESERVE_SOC) / K;
  let nearest = Number.POSITIVE_INFINITY;
  for (const c of GRID_CHARGERS) {
    if (!isOpen(c.id)) continue;
    const km = routeKm(v.x, v.dir, c);
    if (km !== null && km < nearest) nearest = km;
  }
  return range - nearest;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const waitAt = (k: number, c: GridCharger) => (k < c.freeAtPlan ? 0 : QUEUE_STEP_MIN * (k - c.freeAtPlan + 1));

/**
 * Re-route every vehicle whose planned site is closed. Most urgent first (smallest margin, then id); each takes
 * the open site in range (arrival ≥ RESERVE_SOC) with the lowest cost = detour km + wait min + LOW_ARRIVAL_KM ×
 * shortfall below COMFORT_SOC (ties: the nearer site). Stalls run out in processing order, so low-charge vehicles
 * get the near stalls and vehicles with more charge continue to sites further on.
 */
export function planGridReroute(inputs: readonly GridPlanInput[], isOpen: (id: string) => boolean): GridPlan {
  const affected = inputs.filter((v) => v.planned !== null && !isOpen(v.planned));
  const ranked = affected.map((v) => ({ v, margin: marginKm(v, isOpen) })).sort((a, b) => a.margin - b.margin || byId(a.v, b.v));
  const taken = new Map<string, number>();
  const assignments: GridAssignment[] = ranked.map(({ v, margin }, i) => {
    let best: { c: GridCharger; km: number; arrival: number; waitMin: number; detourKm: number; cost: number } | null = null;
    let options = 0;
    for (const c of GRID_CHARGERS) {
      if (!isOpen(c.id)) continue;
      const km = routeKm(v.x, v.dir, c);
      if (km === null) continue;
      const arrival = arrivalSoc(v.soc, km);
      if (arrival < RESERVE_SOC) continue;
      options++;
      const waitMin = waitAt(taken.get(c.id) ?? 0, c);
      const detourKm = 2 * c.spurKm;
      const cost = detourKm + waitMin + LOW_ARRIVAL_KM * Math.max(0, COMFORT_SOC - arrival);
      if (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) <= 1e-9 && km < best.km)) best = { c, km, arrival, waitMin, detourKm, cost };
    }
    if (best) taken.set(best.c.id, (taken.get(best.c.id) ?? 0) + 1);
    const reason: GridReason = !best ? 'none' : options === 1 ? 'only-option' : best.waitMin > 0 ? 'queue' : best.detourKm > 0 ? 'detour' : 'on-route';
    return {
      index: v.index,
      id: v.id,
      rank: i + 1,
      marginKm: margin,
      chargerId: best ? best.c.id : null,
      km: best ? best.km : 0,
      detourKm: best ? best.detourKm : 0,
      arrivalSoc: best ? best.arrival : v.soc,
      waitMin: best ? best.waitMin : 0,
      options,
      reason,
    };
  });

  // baseline: every driver picks the nearest open site in range; stalls go to the closest arrivals first
  const nearest = affected.map((v) => {
    let pick: { c: GridCharger; km: number } | null = null;
    for (const c of GRID_CHARGERS) {
      if (!isOpen(c.id)) continue;
      const km = routeKm(v.x, v.dir, c);
      if (km === null || arrivalSoc(v.soc, km) < RESERVE_SOC) continue;
      if (!pick || km < pick.km) pick = { c, km };
    }
    return { v, pick };
  });
  const waits: number[] = [];
  for (const c of GRID_CHARGERS) {
    const here = nearest.filter((n) => n.pick?.c.id === c.id).sort((a, b) => a.pick!.km - b.pick!.km || byId(a.v, b.v));
    here.forEach((_, k) => waits.push(waitAt(k, c)));
  }

  return {
    affected: affected.map((v) => v.index),
    atRisk: affected.filter((v) => isAtRisk(v, isOpen)).map((v) => v.index),
    assignments,
    meanDetourKm: mean(assignments.map((a) => a.detourKm)),
    meanWaitMin: mean(assignments.map((a) => a.waitMin)),
    uncoordinatedWaitMin: mean(waits),
  };
}

// ───────────────────────────── fleet generator and simulation ─────────────────────────────

export type GridCohort = 'focus' | 'at-risk' | 'more-charge' | 'through';
export interface GridVehicleDef {
  index: number;
  id: string;
  dir: Dir;
  cohort: GridCohort;
  speedKmh: number;
  /** A1 position at t = 0, km */
  x0: number;
  soc0: number;
  planned: string | null;
}

export interface GridScenario {
  track: FleetTrack;
  defs: readonly GridVehicleDef[];
  /** the planner's inputs at GRID_T.plan */
  inputs: readonly GridPlanInput[];
  plan: GridPlan;
  focusId: string;
  /** the focus vehicle's assignment */
  focus: GridAssignment;
  /** story s when the focus vehicle reaches its site */
  focusArriveS: number;
  /** story s when the last at-risk vehicle reaches its site */
  lastAtRiskArriveS: number;
  /** re-routed vehicles per site id */
  bySite: Readonly<Record<string, number>>;
}

export const gridIsOpenAt = (t: number) => (id: string) => id !== GRID_HUB || t < GRID_T.outage || t >= GRID_T.restore;
const hours = (t: number) => (t * GRID_TIME_SCALE) / 3600;
const storyS = (fleetH: number) => (fleetH * 3600) / GRID_TIME_SCALE;

export function buildGridOffline(rng: RngSource, seed: number): GridScenario {
  const focusId = focusVehicleId(GRID_STORY_ID, seed);
  const ids = fleetIds(rng, 59, focusId);
  const r = rng('fleet');
  const defs: GridVehicleDef[] = [];
  const tPlanH = hours(GRID_T.plan);
  const hubOff = gridIsOpenAt(GRID_T.plan);
  const nextId = () => (defs.length === 0 ? focusId : ids[defs.length - 1]!);

  /** a vehicle defined by its state at the plan time */
  const atPlan = (cohort: GridCohort, dir: Dir, speedKmh: number, xPlan: number, socPlan: number) => {
    const d = speedKmh * tPlanH;
    defs.push({ index: defs.length, id: nextId(), dir, cohort, speedKmh, x0: xPlan - dir * d, soc0: socPlan + d * K, planned: GRID_HUB });
  };
  /** at risk: reaches the off-corridor site before the hub, but not the first open site after the hub */
  const atRisk = (cohort: GridCohort, dir: Dir, speedKmh: number, xPlan: number, u: number) => {
    const own = gridCharger(dir === 1 ? 'ch-hill' : 'ch-river');
    const needOwn = routeKm(xPlan, dir, own)! * K + RESERVE_SOC;
    const needPlan = currentPlanKm({ index: 0, id: '', x: xPlan, dir, soc: 1, planned: GRID_HUB }, hubOff)! * K + RESERVE_SOC;
    atPlan(cohort, dir, speedKmh, xPlan, needOwn + u * (needPlan - needOwn));
  };
  /** more charge: reaches the next corridor site with at least COMFORT_SOC */
  const moreCharge = (dir: Dir, speedKmh: number, xPlan: number, extra: number) => {
    const target = gridCharger(dir === 1 ? 'ch-ridge' : 'ch-mill');
    atPlan('more-charge', dir, speedKmh, xPlan, routeKm(xPlan, dir, target)! * K + COMFORT_SOC + extra);
  };
  const through = (dir: Dir, speedKmh: number, x0: number, soc0: number) => {
    defs.push({ index: defs.length, id: nextId(), dir, cohort: 'through', speedKmh, x0, soc0, planned: null });
  };

  atRisk('focus', 1, 95, 66, 0.45);
  for (let i = 0; i < 3; i++) atRisk('at-risk', 1, r.uniform(88, 102), r.uniform(60, 74), r.uniform(0.25, 0.75));
  for (let i = 0; i < 4; i++) atRisk('at-risk', -1, r.uniform(88, 102), r.uniform(110, 122), r.uniform(0.25, 0.75));
  for (let i = 0; i < 7; i++) moreCharge(1, r.uniform(85, 105), r.uniform(52, 86), r.uniform(0.02, 0.18));
  for (let i = 0; i < 7; i++) moreCharge(-1, r.uniform(85, 105), r.uniform(98, 132), r.uniform(0.02, 0.18));
  for (let i = 0; i < 19; i++) through(1, r.uniform(85, 105), r.uniform(2, 72), r.uniform(0.62, 0.95));
  for (let i = 0; i < 19; i++) through(-1, r.uniform(85, 105), r.uniform(108, 178), r.uniform(0.62, 0.95));

  const inputs: GridPlanInput[] = defs.map((v) => {
    const d = v.speedKmh * tPlanH;
    return { index: v.index, id: v.id, x: v.x0 + v.dir * d, dir: v.dir, soc: v.soc0 - d * K, planned: v.planned };
  });
  const plan = planGridReroute(inputs, hubOff);
  const atRiskSet = new Set(plan.atRisk);
  const assignOf = new Map(plan.assignments.map((a) => [a.index, a] as const));

  // arrival, queue and charge timing per re-routed vehicle; parking slots in arrival order per site
  const timing = new Map<number, { arriveS: number; chargeS: number; slot: number }>();
  const slotsUsed = new Map<string, number>();
  plan.assignments
    .filter((a) => a.chargerId !== null)
    .map((a) => ({ a, arriveS: GRID_T.plan + storyS(a.km / defs[a.index]!.speedKmh) }))
    .sort((p, q) => p.arriveS - q.arriveS || p.a.rank - q.a.rank)
    .forEach(({ a, arriveS }) => {
      const slot = slotsUsed.get(a.chargerId!) ?? 0;
      slotsUsed.set(a.chargerId!, slot + 1);
      timing.set(a.index, { arriveS, chargeS: arriveS + (a.waitMin * 60) / GRID_TIME_SCALE, slot });
    });

  const lane = (dir: Dir) => (dir === 1 ? LANE_KM : -LANE_KM);
  const onA1 = (x: number, dir: Dir): [number, number] => [x, yAt(GRID_HIGHWAY, x) + lane(dir)];
  const parked = (c: GridCharger, slot: number): [number, number] => {
    const [x, y] = chargerPoint(c);
    const ang = (slot * Math.PI) / 3;
    return [x + 1.6 * Math.cos(ang), y + 1.6 * Math.sin(ang)];
  };

  const stateAt = (v: GridVehicleDef, t: number): FleetVehicleState => {
    const a = assignOf.get(v.index);
    if (!a || a.chargerId === null || t < GRID_T.plan) {
      const d = v.speedKmh * hours(t);
      const x = v.x0 + v.dir * d;
      const soc = v.soc0 - d * K;
      const [px, py] = onA1(x, v.dir);
      let status: FleetStatus = soc < LOW_SOC ? 'low' : 'ok';
      let note: string | undefined = v.planned ? `Planned stop: ${gridCharger(v.planned).label}` : undefined;
      if (v.planned && t >= GRID_T.outage) {
        status = t >= GRID_T.assess && atRiskSet.has(v.index) ? 'critical' : 'watch';
        note = status === 'critical' ? 'Hub offline: cannot reach an open site on this plan' : 'Hub offline: waiting for a new plan';
      }
      return note ? { x: r2(px), y: r2(py), soc: r3(soc), status, note } : { x: r2(px), y: r2(py), soc: r3(soc), status };
    }
    const c = gridCharger(a.chargerId);
    const xP = inputs[v.index]!.x;
    const socP = inputs[v.index]!.soc;
    const d = v.speedKmh * (hours(t) - hours(GRID_T.plan));
    const tm = timing.get(v.index)!;
    if (d < a.km) {
      const hwKm = Math.abs(c.junctionX - xP);
      let p: [number, number];
      if (d <= hwKm) p = onA1(xP + v.dir * d, v.dir);
      else {
        const [jx, jy] = onA1(c.junctionX, v.dir);
        const [cx, cy] = chargerPoint(c);
        const u = c.spurKm > 0 ? (d - hwKm) / c.spurKm : 1;
        p = [jx + (cx - jx) * u, jy + (cy - jy) * u];
      }
      return { x: r2(p[0]), y: r2(p[1]), soc: r3(socP - d * K), status: 'rerouted', note: `To ${c.label}: ${qty(a.km - d, 'km')}, arrives with ${pct(a.arrivalSoc)}` };
    }
    const [px, py] = parked(c, tm.slot);
    if (t < tm.chargeS) return { x: r2(px), y: r2(py), soc: r3(a.arrivalSoc), status: 'queued', note: `At ${c.label}, waiting for a stall` };
    const soc = Math.min(CHARGED_SOC, a.arrivalSoc + ((t - tm.chargeS) * GRID_TIME_SCALE * SOC_PER_CHARGE_MIN) / 60);
    if (soc >= CHARGED_SOC) return { x: r2(px), y: r2(py), soc: r3(soc), status: 'ok', note: `Charged to ${pct(CHARGED_SOC)} at ${c.label}` };
    return { x: r2(px), y: r2(py), soc: r3(soc), status: 'charging', note: `Charging at ${c.label}` };
  };

  const frames: FleetFrame[] = [];
  for (let t = 0; t <= GRID_DURATION_S; t += GRID_FRAME_STEP_S) {
    const vehicles = defs.map((v) => stateAt(v, t));
    const open = gridIsOpenAt(t);
    const sites: Record<string, 'online' | 'offline' | 'busy' | 'closed'> = {};
    for (const c of GRID_CHARGERS) {
      // busy while re-routed vehicles fill the free stalls or one of them waits for a stall
      const here = vehicles.filter((s, i) => (s.status === 'charging' || s.status === 'queued') && assignOf.get(i)?.chargerId === c.id);
      const busy = here.some((s) => s.status === 'queued') || (here.length > 0 && here.length >= c.freeAtPlan);
      sites[c.id] = !open(c.id) ? 'offline' : busy ? 'busy' : 'online';
    }
    frames.push({ t, vehicles, sites });
  }

  const vehicles: FleetVehicle[] = defs.map((v) =>
    v.cohort === 'focus'
      ? { id: v.id, label: 'This vehicle (3D view)', group: v.dir === 1 ? 'Eastbound' : 'Westbound', focus: true }
      : { id: v.id, label: v.id, group: v.dir === 1 ? 'Eastbound' : 'Westbound' },
  );

  const kpi = (atRiskN: number, rerouted: number, detour: number, wait: number) => ({
    atRisk: atRiskN,
    stranded: 0,
    detourKm: Math.round(detour * 10) / 10,
    queueMin: Math.round(wait * 10) / 10,
    rerouted,
  });
  const track: FleetTrack = {
    title: `A1 corridor: ${defs.length} vehicles, fleet time ${GRID_TIME_SCALE}×`,
    map: gridMap(),
    vehicles,
    frames,
    kpiDefs: [
      { id: 'atRisk', label: 'At risk', unit: 'vehicles' },
      { id: 'stranded', label: 'Stranded', unit: 'vehicles' },
      { id: 'detourKm', label: 'Mean detour', unit: 'km' },
      { id: 'queueMin', label: 'Mean wait', unit: 'min' },
      { id: 'rerouted', label: 'Re-routed', unit: 'vehicles' },
    ],
    kpis: [
      { t: 0, values: kpi(0, 0, 0, 0) },
      { t: GRID_T.assess, values: kpi(plan.atRisk.length, 0, 0, plan.uncoordinatedWaitMin) },
      { t: GRID_T.plan, values: kpi(0, plan.assignments.length, plan.meanDetourKm, plan.meanWaitMin) },
    ],
  };

  const bySite: Record<string, number> = {};
  for (const a of plan.assignments) if (a.chargerId) bySite[a.chargerId] = (bySite[a.chargerId] ?? 0) + 1;
  const arrive = (i: number) => timing.get(i)?.arriveS ?? GRID_DURATION_S;
  return {
    track,
    defs,
    inputs,
    plan,
    focusId,
    focus: assignOf.get(0)!,
    focusArriveS: arrive(0),
    lastAtRiskArriveS: Math.max(...plan.atRisk.map(arrive)),
    bySite,
  };
}
