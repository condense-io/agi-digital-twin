/**
 * Drive-cycle physics model (SYNTHETIC, illustrative): per route segment, road load (rolling + aero with headwind),
 * inertia at stops and slowdowns, regen and coasting, HVAC and a lumped pack thermal node. The cloud twin runs it
 * for the habitual profile and searches a grid of candidate profiles under a trip-time and a pack-temperature limit.
 */
import type { TwinStudy } from '@/story/contracts';
import { VEHICLE } from '@/core/vehicleSpec';
import { grp, u } from './text';

export interface TripSegment {
  id: string;
  label: string;
  km: number;
  limitKmh: number;
  stops: number;
  slowdowns: number;
  slowKmh: number;
  /** share of the headwind the segment sees (built-up streets shelter it) */
  windExposure: number;
}

/** Tonight's planned route home (18.4 km: 13 stops, 24 slowdowns). */
export const TRIP: readonly TripSegment[] = [
  { id: 'city', label: 'City streets', km: 3.2, limitKmh: 32, stops: 4, slowdowns: 9, slowKmh: 12, windExposure: 0.3 },
  { id: 'arterial', label: 'Arterial road', km: 6.8, limitKmh: 50, stops: 5, slowdowns: 6, slowKmh: 25, windExposure: 0.6 },
  { id: 'ring', label: 'Ring road', km: 6.1, limitKmh: 70, stops: 1, slowdowns: 2, slowKmh: 40, windExposure: 1.0 },
  { id: 'residential', label: 'Residential streets', km: 2.3, limitKmh: 28, stops: 3, slowdowns: 7, slowKmh: 12, windExposure: 0.2 },
];

export interface DriveEnv {
  latitude: number;
  longitude: number;
  altitudeM: number;
  ambientC: number;
  humidityPct: number;
  headwindKmh: number;
  packStartC: number;
  socStart: number;
}

/** The drive-cycle story's conditions: a warm night on an urban plateau. */
export const DRIVE_ENV: DriveEnv = { latitude: 18.5204, longitude: 73.8567, altitudeM: 560, ambientC: 31, humidityPct: 78, headwindKmh: 12, packStartC: 33, socStart: 0.78 };

export interface DriveProfile {
  accelMs2: number;
  brakeMs2: number;
  /** cruise speed ÷ the limit */
  cruiseFactor: number;
  /** share of braking energy that goes through regen */
  regenShare: number;
  /** share of each slowdown done by coasting */
  coastShare: number;
  cabinSetC: number;
  preCool: boolean;
}

export const HABITUAL: DriveProfile = { accelMs2: 1.6, brakeMs2: 2.4, cruiseFactor: 1.03, regenShare: 0.4, coastShare: 0, cabinSetC: 20, preCool: false };

export const DC = {
  massKg: VEHICLE.mass + 80,
  rotFactor: 1.04,
  g: 9.81,
  etaRegen: 0.88,
  stopDwellS: 20,
  usableKwh: 40,
  baseAuxKw: 0.35,
  heatCPerKwh: 1.6,
  coolCPerKwh: 9,
  chillerKw: 0.9,
  preCoolKw: 0.6,
  packTargetC: 35,
  preCoolTargetC: 33,
} as const;

export interface SegmentResult {
  id: string;
  timeS: number;
  tractionKwh: number;
  regenKwh: number;
  auxKwh: number;
  batteryKwh: number;
  packEndC: number;
}

export interface TripResult {
  segments: readonly SegmentResult[];
  km: number;
  timeS: number;
  kwh: number;
  kwhPer100km: number;
  regenKwh: number;
  packPeakC: number;
  socEnd: number;
}

/** ρ = 1.225·e^(−h/8500)·288.15/(273.15 + T), kg/m³ */
export function airDensity(altitudeM: number, ambientC: number): number {
  return 1.225 * Math.exp(-altitudeM / 8500) * (288.15 / (273.15 + ambientC));
}

export function simulateTrip(env: DriveEnv, p: DriveProfile, trip: readonly TripSegment[] = TRIP): TripResult {
  const m = DC.massKg;
  const mEff = m * DC.rotFactor;
  const rho = airDensity(env.altitudeM, env.ambientC);
  const etaDrive = 0.92 - 0.05 * Math.max(0, p.accelMs2 - 1.0);
  const hvacKw = 0.07 * Math.max(0, env.ambientC - p.cabinSetC) * (1 + 0.006 * Math.max(0, env.humidityPct - 50));
  let pack = env.packStartC;
  let peak = pack;
  const segments: SegmentResult[] = [];
  for (const s of trip) {
    const v = (s.limitKmh * p.cruiseFactor) / 3.6;
    const vs = s.slowKmh / 3.6;
    const vWind = (env.headwindKmh / 3.6) * s.windExposure;
    const d = s.km * 1000;
    const eRoad = d * (VEHICLE.crr * m * DC.g + 0.5 * rho * VEHICLE.cdA * (v + vWind) * (v + vWind));
    const eKin = s.stops * 0.5 * mEff * v * v + s.slowdowns * 0.5 * mEff * (v * v - vs * vs);
    const tractionJ = (eRoad + eKin) / etaDrive;
    const regenJ = eKin * (1 - p.coastShare) * p.regenShare * DC.etaRegen;
    const coastJ = (eKin * p.coastShare) / etaDrive;
    const timeS =
      d / v +
      s.stops * (v / (2 * p.accelMs2) + v / (2 * p.brakeMs2) + DC.stopDwellS) +
      s.slowdowns * (((v - vs) * (v - vs)) / (2 * v)) * (1 / p.accelMs2 + 1 / p.brakeMs2);
    const chillKw = p.preCool ? (pack > DC.preCoolTargetC ? DC.chillerKw : DC.preCoolKw) : pack > DC.packTargetC ? DC.chillerKw : 0;
    const auxJ = (DC.baseAuxKw + hvacKw + chillKw) * 1000 * timeS;
    const batteryJ = tractionJ - regenJ - coastJ + auxJ;
    const tractionKwh = tractionJ / 3.6e6;
    pack += DC.heatCPerKwh * tractionKwh * (1 + 0.5 * Math.max(0, p.accelMs2 - 1)) - DC.coolCPerKwh * chillKw * (timeS / 3600);
    peak = Math.max(peak, pack);
    segments.push({ id: s.id, timeS, tractionKwh, regenKwh: regenJ / 3.6e6, auxKwh: auxJ / 3.6e6, batteryKwh: batteryJ / 3.6e6, packEndC: pack });
  }
  const km = trip.reduce((a, s) => a + s.km, 0);
  const timeS = segments.reduce((a, s) => a + s.timeS, 0);
  const kwh = segments.reduce((a, s) => a + s.batteryKwh, 0);
  return { segments, km, timeS, kwh, kwhPer100km: (kwh / km) * 100, regenKwh: segments.reduce((a, s) => a + s.regenKwh, 0), packPeakC: peak, socEnd: env.socStart - kwh / DC.usableKwh };
}

/** The candidate grid the twin searches (4 × 2 × 2 × 2 × 2 = 64 profiles) and its limits. */
export const SEARCH = {
  accel: [1.0, 1.2, 1.4, 1.6],
  regen: [0.6, 0.85],
  coast: [0, 0.25],
  preCool: [false, true],
  cabin: [20, 22],
  brakeMs2: 2.0,
  cruiseFactor: 1.0,
  maxTimeRatio: 1.04,
  maxPackC: 35,
} as const;

export interface SearchResult {
  candidates: number;
  feasible: number;
  best: DriveProfile;
  optimised: TripResult;
  habitual: TripResult;
}

/** Lowest-energy profile with trip time ≤ 1.04 × habitual and pack peak ≤ 35 °C (the first found wins ties). */
export function searchProfiles(env: DriveEnv = DRIVE_ENV): SearchResult {
  const habitual = simulateTrip(env, HABITUAL);
  let best: DriveProfile | null = null;
  let optimised: TripResult | null = null;
  let candidates = 0;
  let feasible = 0;
  for (const accelMs2 of SEARCH.accel)
    for (const regenShare of SEARCH.regen)
      for (const coastShare of SEARCH.coast)
        for (const preCool of SEARCH.preCool)
          for (const cabinSetC of SEARCH.cabin) {
            candidates++;
            const p: DriveProfile = { accelMs2, brakeMs2: SEARCH.brakeMs2, cruiseFactor: SEARCH.cruiseFactor, regenShare, coastShare, cabinSetC, preCool };
            const r = simulateTrip(env, p);
            if (r.timeS > habitual.timeS * SEARCH.maxTimeRatio || r.packPeakC > SEARCH.maxPackC) continue;
            feasible++;
            if (!optimised || r.kwh < optimised.kwh - 1e-9) {
              best = p;
              optimised = r;
            }
          }
  if (!best || !optimised) throw new Error('drive-cycle search found no feasible profile');
  return { candidates, feasible, best, optimised, habitual };
}

const rnd = (v: number, dp: number): number => Number(v.toFixed(dp));

/** payload.study for digital-twin.drive-cycle. */
export function driveCycleStudy(env: DriveEnv = DRIVE_ENV, sr: SearchResult = searchProfiles(env)): TwinStudy {
  const h = sr.habitual;
  const o = sr.optimised;
  const b = sr.best;
  let acc = 0;
  const kmAt = [0, ...TRIP.map((s) => (acc += s.km))];
  return {
    kind: 'drive-cycle',
    title: 'Route home: habitual and optimised',
    context: [
      { label: 'Position', value: `${env.latitude.toFixed(4)}° N, ${env.longitude.toFixed(4)}° E` },
      { label: 'Altitude', value: u(env.altitudeM, 'm') },
      { label: 'Conditions', value: `${u(env.ambientC, '°C')}, ${u(env.humidityPct, '%')} humidity, night` },
      { label: 'Wind', value: `${u(env.headwindKmh, 'km/h')} headwind` },
      { label: 'Air density', value: u(airDensity(env.altitudeM, env.ambientC), 'kg/m³', 3) },
      { label: 'Route', value: `${u(h.km, 'km', 1)}, 13 stops, 24 slowdowns` },
      { label: 'Profiles searched', value: `${grp(sr.candidates)}, ${grp(sr.feasible)} within limits` },
    ],
    metrics: [
      { id: 'energy', label: 'Energy use', unit: 'kWh/100 km', before: rnd(h.kwhPer100km, 2), after: rnd(o.kwhPer100km, 2), better: 'lower' },
      { id: 'trip-time', label: 'Trip time', unit: 'min', before: rnd(h.timeS / 60, 2), after: rnd(o.timeS / 60, 2), better: 'lower' },
      { id: 'pack-peak', label: 'Battery peak temperature', unit: '°C', before: rnd(h.packPeakC, 2), after: rnd(o.packPeakC, 2), better: 'lower' },
      { id: 'regen', label: 'Energy recovered by regen', unit: 'kWh', before: rnd(h.regenKwh, 3), after: rnd(o.regenKwh, 3), better: 'higher' },
      { id: 'arrival-soc', label: 'Charge on arrival', unit: '%', before: rnd(h.socEnd * 100, 2), after: rnd(o.socEnd * 100, 2), better: 'higher' },
    ],
    series: [
      { id: 'energy-by-segment', label: 'Energy by segment', unit: 'kWh', points: TRIP.map((_, i) => [i + 1, rnd(h.segments[i]!.batteryKwh, 3), rnd(o.segments[i]!.batteryKwh, 3)] as const) },
      {
        id: 'pack-temp',
        label: 'Pack temperature along the route',
        unit: '°C',
        points: kmAt.map((k, i) => [rnd(k, 1), rnd(i === 0 ? env.packStartC : h.segments[i - 1]!.packEndC, 2), rnd(i === 0 ? env.packStartC : o.segments[i - 1]!.packEndC, 2)] as const),
      },
    ],
    regions: [
      {
        id: 'route',
        label: 'Planned route',
        climate: 'Warm night',
        settings: [
          { label: 'Acceleration limit', global: u(HABITUAL.accelMs2, 'm/s²', 1), tuned: u(b.accelMs2, 'm/s²', 1) },
          { label: 'Braking', global: 'Late, friction first', tuned: 'Early, regen first' },
          { label: 'Regen share of braking', global: u(HABITUAL.regenShare * 100, '%'), tuned: u(b.regenShare * 100, '%') },
          { label: 'Coast before slowdowns', global: 'Off', tuned: u(b.coastShare * 100, '%') },
          { label: 'Cruise speed', global: `${u(HABITUAL.cruiseFactor * 100, '%')} of limit`, tuned: `${u(b.cruiseFactor * 100, '%')} of limit` },
          { label: 'Cabin set point', global: u(HABITUAL.cabinSetC, '°C'), tuned: u(b.cabinSetC, '°C') },
          { label: 'Battery pre-cooling', global: 'Off', tuned: b.preCool ? `On, toward ${u(DC.preCoolTargetC, '°C')}` : 'Off' },
        ],
      },
    ],
  };
}
