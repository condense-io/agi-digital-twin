/**
 * Regional calibration model (SYNTHETIC, illustrative): energy, thermal derate, regen acceptance, hot-day pack peak
 * and calendar ageing for one region and one calibration. The twin evaluates every region on the global calibration
 * and on its tuned calibration.
 */
import type { FleetTrack, FleetVehicle, FleetVehicleState, TwinStudy } from '@/story/contracts';
import type { Rng } from '@/core/rng';
import { grp, u } from './text';

export type RegionId = 'hot-desert' | 'cold-north' | 'mountain' | 'humid-coast';
export type HvacMode = 'auto' | 'dehumidify' | 'heat-seats-first';

export interface Calibration {
  coolTargetC: number;
  heatTargetC: number;
  peakKw: number;
  regenKw: number;
  chargeLimitPct: number;
  hvac: HvacMode;
}

export interface Region {
  id: RegionId;
  label: string;
  climate: string;
  position: string;
  altitudeM: number;
  ambientC: number;
  humidityPct: number;
  /** share of driving on long descents */
  descentShare: number;
  avgKmh: number;
  vehicles: number;
  tuned: Calibration;
}

export const GLOBAL_CAL: Calibration = { coolTargetC: 35, heatTargetC: 10, peakKw: 105, regenKw: 50, chargeLimitPct: 90, hvac: 'auto' };

export const REGIONS: readonly Region[] = [
  { id: 'hot-desert', label: 'Hot desert', climate: 'Hot and dry', position: '24.5° N, 54.4° E', altitudeM: 10, ambientC: 41, humidityPct: 20, descentShare: 0.02, avgKmh: 48, vehicles: 4600, tuned: { coolTargetC: 30, heatTargetC: 10, peakKw: 95, regenKw: 50, chargeLimitPct: 80, hvac: 'auto' } },
  { id: 'cold-north', label: 'Cold north', climate: 'Cold winter', position: '63.8° N, 20.3° E', altitudeM: 15, ambientC: -12, humidityPct: 85, descentShare: 0.03, avgKmh: 55, vehicles: 3900, tuned: { coolTargetC: 35, heatTargetC: 18, peakKw: 105, regenKw: 50, chargeLimitPct: 90, hvac: 'heat-seats-first' } },
  { id: 'mountain', label: 'Mountain', climate: 'Alpine', position: '32.2° N, 77.2° E', altitudeM: 2050, ambientC: 8, humidityPct: 55, descentShare: 0.3, avgKmh: 36, vehicles: 2700, tuned: { coolTargetC: 33, heatTargetC: 12, peakKw: 105, regenKw: 50, chargeLimitPct: 80, hvac: 'auto' } },
  { id: 'humid-coast', label: 'Humid coast', climate: 'Hot and humid', position: '13.1° N, 80.3° E', altitudeM: 7, ambientC: 32, humidityPct: 80, descentShare: 0.01, avgKmh: 30, vehicles: 7200, tuned: { coolTargetC: 32, heatTargetC: 10, peakKw: 105, regenKw: 50, chargeLimitPct: 90, hvac: 'dehumidify' } },
];

/** The focus vehicle's region (the 3D vehicle runs the 41 °C city-hot drive). */
export const FOCUS_REGION: RegionId = 'hot-desert';

export const CAL = {
  e0: 12.0,
  speedK: 0.0019,
  climbK: 30,
  coolK: 0.07,
  heatK: 0.09,
  condCoolK: 0.07,
  condHeatK: 0.06,
  selfHeatC: 8,
  brakeBase: 3.2,
  brakeDescent: 22,
  demandBase: 30,
  demandDescent: 110,
  etaRegen: 0.88,
  hotDayC: 5,
  loadRiseC: 10,
  loopShare: 0.55,
  peakKwRelief: 0.08,
  derateOnsetC: 45,
  derateK: 25,
  ageBase: 1.1,
  ageRefC: 20,
  ageDoubleC: 12,
} as const;

export interface RegionKpis {
  kwhPer100km: number;
  derateMinPer1000km: number;
  regenPct: number;
  packPeakC: number;
  agePctPerYear: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function evaluate(r: Region, c: Calibration): RegionKpis {
  const T = r.ambientC;
  const hvacKw =
    T >= 22
      ? CAL.coolK * (T - 22) * (1 + 0.006 * Math.max(0, r.humidityPct - 50)) * (c.hvac === 'dehumidify' ? 0.85 : 1)
      : CAL.heatK * Math.max(0, 18 - T) * (c.hvac === 'heat-seats-first' ? 0.75 : 1);
  const condKw = CAL.condCoolK * Math.max(0, T - c.coolTargetC) + CAL.condHeatK * Math.max(0, c.heatTargetC - (T + CAL.selfHeatC));
  const packC = Math.max(T + CAL.selfHeatC, c.heatTargetC);
  const coldFactor = clamp(packC / 20, 0.3, 1);
  const headroom = 1 - (r.descentShare * Math.max(0, c.chargeLimitPct - 80)) / 20;
  const acceptance = Math.min(1, c.regenKw / (CAL.demandBase + CAL.demandDescent * r.descentShare)) * coldFactor * headroom;
  const brake = CAL.brakeBase + CAL.brakeDescent * r.descentShare;
  const kwh = CAL.e0 + CAL.speedK * (r.avgKmh - 40) ** 2 + CAL.climbK * r.descentShare + (100 / r.avgKmh) * (hvacKw + condKw) - brake * acceptance * CAL.etaRegen;
  const hot = T + CAL.hotDayC;
  const packPeakC = c.coolTargetC + CAL.loopShare * Math.max(0, hot + CAL.loadRiseC - c.coolTargetC) - Math.max(0, 105 - c.peakKw) * CAL.peakKwRelief;
  const derate = CAL.derateK * Math.max(0, packPeakC - CAL.derateOnsetC) ** 2;
  const packAvgC = Math.max((T + c.coolTargetC) / 2, c.heatTargetC);
  const age = CAL.ageBase * Math.pow(2, (packAvgC - CAL.ageRefC) / CAL.ageDoubleC) * (0.55 + 0.009 * (c.chargeLimitPct - 50));
  return { kwhPer100km: kwh, derateMinPer1000km: derate, regenPct: acceptance * 100, packPeakC, agePctPerYear: age };
}

export interface RegionResult {
  region: Region;
  global: RegionKpis;
  tuned: RegionKpis;
}

export function evaluateRegions(): RegionResult[] {
  return REGIONS.map((region) => ({ region, global: evaluate(region, GLOBAL_CAL), tuned: evaluate(region, region.tuned) }));
}

const HVAC_WORD: Readonly<Record<HvacMode, string>> = { auto: 'Automatic', dehumidify: 'Dehumidify first', 'heat-seats-first': 'Seat heating first' };
const rnd = (v: number, dp: number): number => Number(v.toFixed(dp));

/** payload.study for digital-twin.regional-calibration. */
export function calibrationStudy(results: readonly RegionResult[] = evaluateRegions()): TwinStudy {
  const focus = results.find((r) => r.region.id === FOCUS_REGION)!;
  const total = results.reduce((a, r) => a + r.region.vehicles, 0);
  const g = focus.global;
  const t = focus.tuned;
  return {
    kind: 'calibration',
    title: 'One global calibration against four regional ones',
    context: [
      { label: 'Focus vehicle region', value: `${focus.region.label}, ${focus.region.position}` },
      { label: 'Altitude', value: u(focus.region.altitudeM, 'm') },
      { label: 'Conditions', value: `${u(focus.region.ambientC, '°C')}, ${u(focus.region.humidityPct, '%')} humidity, afternoon` },
      { label: 'Fleet', value: `${grp(total)} vehicles in 4 climate regions` },
      { label: 'Global calibration', value: '4.2.0 in every region' },
    ],
    metrics: [
      { id: 'derate', label: 'Thermal derate', unit: 'min per 1000 km', before: rnd(g.derateMinPer1000km, 1), after: rnd(t.derateMinPer1000km, 1), better: 'lower' },
      { id: 'pack-peak', label: 'Pack peak on a hot day', unit: '°C', before: rnd(g.packPeakC, 1), after: rnd(t.packPeakC, 1), better: 'lower' },
      { id: 'ageing', label: 'Capacity loss per year', unit: '%', before: rnd(g.agePctPerYear, 2), after: rnd(t.agePctPerYear, 2), better: 'lower' },
      { id: 'energy', label: 'Energy use', unit: 'kWh/100 km', before: rnd(g.kwhPer100km, 2), after: rnd(t.kwhPer100km, 2), better: 'lower' },
    ],
    series: [
      { id: 'derate-by-region', label: 'Thermal derate by region', unit: 'min per 1000 km', points: results.map((r, i) => [i + 1, rnd(r.global.derateMinPer1000km, 1), rnd(r.tuned.derateMinPer1000km, 1)] as const) },
      { id: 'energy-by-region', label: 'Energy use by region', unit: 'kWh/100 km', points: results.map((r, i) => [i + 1, rnd(r.global.kwhPer100km, 2), rnd(r.tuned.kwhPer100km, 2)] as const) },
      { id: 'regen-by-region', label: 'Regen recovered by region', unit: '%', points: results.map((r, i) => [i + 1, rnd(r.global.regenPct, 1), rnd(r.tuned.regenPct, 1)] as const) },
    ],
    regions: results.map((r) => ({
      id: r.region.id,
      label: r.region.label,
      climate: `${r.region.climate}, ${u(r.region.ambientC, '°C')}, ${r.region.position}`,
      settings: [
        { label: 'Battery cooling target', global: u(GLOBAL_CAL.coolTargetC, '°C'), tuned: u(r.region.tuned.coolTargetC, '°C') },
        { label: 'Battery pre-heat for regen', global: u(GLOBAL_CAL.heatTargetC, '°C'), tuned: u(r.region.tuned.heatTargetC, '°C') },
        { label: 'Peak power', global: u(GLOBAL_CAL.peakKw, 'kW'), tuned: u(r.region.tuned.peakKw, 'kW') },
        { label: 'Daily charge limit', global: u(GLOBAL_CAL.chargeLimitPct, '%'), tuned: u(r.region.tuned.chargeLimitPct, '%') },
        { label: 'Cabin climate', global: HVAC_WORD[GLOBAL_CAL.hvac], tuned: HVAC_WORD[r.region.tuned.hvac] },
        { label: 'Energy use', global: u(r.global.kwhPer100km, 'kWh/100 km', 1), tuned: u(r.tuned.kwhPer100km, 'kWh/100 km', 1) },
        { label: 'Thermal derate per 1000\u00a0km', global: u(r.global.derateMinPer1000km, 'min'), tuned: u(r.tuned.derateMinPer1000km, 'min') },
        { label: 'Regen recovered', global: u(r.global.regenPct, '%'), tuned: u(r.tuned.regenPct, '%') },
      ],
    })),
  };
}

/** Map layout (km plane): the four regions as a 2 × 2 schematic. */
const MAP_REGIONS = [
  { id: 'hot-desert', x: 4, y: 4 },
  { id: 'cold-north', x: 62, y: 4 },
  { id: 'mountain', x: 4, y: 42 },
  { id: 'humid-coast', x: 62, y: 42 },
] as const;
const REGION_W = 54;
const REGION_H = 34;
/** Sample vehicles per region on the map (the fleet counts are aggregates). */
export const FLEET_SAMPLE = 8;
/** Key-frame times (story s) of the regional release. */
export const RELEASE_T = { start: 0, focus: 68, hotDesert: 120, staged: 200, end: 240 } as const;

/** payload.fleet: 32 sample vehicles in 4 regions; the focus vehicle is the first hot-desert one. */
export function calibrationFleet(rng: Rng, focusLabel: string): FleetTrack {
  const vehicles: FleetVehicle[] = [];
  const pos: { x: number; y: number }[] = [];
  const regionOf: RegionId[] = [];
  for (const mr of MAP_REGIONS) {
    const region = REGIONS.find((r) => r.id === mr.id)!;
    for (let k = 0; k < FLEET_SAMPLE; k++) {
      const focus = mr.id === FOCUS_REGION && k === 0;
      vehicles.push({ id: `${mr.id}-${k + 1}`, label: focus ? focusLabel : `Q1-${rng.int(1000, 9999)}`, group: region.label, ...(focus ? { focus: true } : {}) });
      pos.push({ x: Math.round((mr.x + 4 + rng.uniform(0, REGION_W - 8)) * 10) / 10, y: Math.round((mr.y + 4 + rng.uniform(0, REGION_H - 8)) * 10) / 10 });
      regionOf.push(mr.id);
    }
  }
  const status = (t: number, i: number): FleetVehicleState['status'] => {
    const reg = regionOf[i]!;
    const focus = !!vehicles[i]!.focus;
    if (t < RELEASE_T.focus) return 'ok';
    if (t < RELEASE_T.hotDesert) return focus ? 'updated' : reg === FOCUS_REGION ? 'queued' : 'ok';
    if (t < RELEASE_T.staged) return reg === FOCUS_REGION ? 'updated' : 'queued';
    return reg === 'mountain' ? 'held' : 'updated';
  };
  const frameTimes = [RELEASE_T.start, RELEASE_T.focus, RELEASE_T.hotDesert, RELEASE_T.staged, RELEASE_T.end];
  const count = (t: number) => {
    if (t < RELEASE_T.focus) return 0;
    if (t < RELEASE_T.hotDesert) return 1;
    const hd = REGIONS.find((r) => r.id === 'hot-desert')!.vehicles;
    if (t < RELEASE_T.staged) return hd;
    return REGIONS.filter((r) => r.id !== 'mountain').reduce((a, r) => a + r.vehicles, 0);
  };
  return {
    title: 'Regional calibration release',
    map: {
      widthKm: 120,
      heightKm: 80,
      roads: [],
      sites: [],
      regions: MAP_REGIONS.map((mr) => {
        const region = REGIONS.find((r) => r.id === mr.id)!;
        return { id: mr.id, label: region.label, climate: region.climate, x: mr.x, y: mr.y, w: REGION_W, h: REGION_H };
      }),
    },
    vehicles,
    frames: frameTimes.map((t) => ({ t, vehicles: pos.map((p, i) => ({ x: p.x, y: p.y, status: status(t, i) })) })),
    kpiDefs: [{ id: 'regional', label: 'On a regional calibration', unit: 'vehicles' }],
    kpis: frameTimes.map((t) => ({ t, values: { regional: count(t) } })),
  };
}
