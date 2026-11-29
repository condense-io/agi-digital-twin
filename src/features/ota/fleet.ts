import type { Rng } from '@/core/rng';
import type { FleetMap, FleetStatus, FleetTrack, FleetVehicle } from '@/story/contracts';

/** One schematic metro map for every OTA fleet view (km plane). */
export const OTA_MAP: FleetMap = {
  widthKm: 48,
  heightKm: 32,
  roads: [
    { id: 'ring', label: 'Ring road', kind: 'urban', points: [[8, 6], [40, 6], [44, 16], [40, 26], [8, 26], [4, 16], [8, 6]] },
    { id: 'm1', label: 'Highway M1', kind: 'highway', points: [[0, 16], [48, 16]] },
    { id: 'm2', label: 'Highway M2', kind: 'highway', points: [[24, 0], [24, 32]] },
  ],
  sites: [
    { id: 'sc-north', kind: 'service-centre', label: 'Service centre North', x: 20, y: 7, capacity: 120 },
    { id: 'sc-east', kind: 'service-centre', label: 'Service centre East', x: 38, y: 18, capacity: 120 },
    { id: 'sc-south', kind: 'service-centre', label: 'Service centre South', x: 26, y: 25, capacity: 120 },
    { id: 'sc-west', kind: 'service-centre', label: 'Service centre West', x: 9, y: 15, capacity: 120 },
    { id: 'depot', kind: 'depot', label: 'Fleet depot', x: 31, y: 10 },
  ],
  regions: [{ id: 'metro', label: 'Metro area', x: 2, y: 2, w: 44, h: 28 }],
};

export interface FleetSampleVehicle {
  vehicle: FleetVehicle;
  home: readonly [number, number];
  orbit: { r: number; w: number; phase: number };
  /** [t, status, note] sorted by t, first at t = 0 */
  schedule: readonly (readonly [number, FleetStatus, string])[];
  /** while t ≥ serviceFromS the vehicle sits at serviceAt */
  serviceAt?: readonly [number, number];
  serviceFromS?: number;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** 5 draws in this order: home x, home y, orbit radius, angular speed, phase. */
export function placeVehicle(rng: Rng, area: { x: number; y: number; w: number; h: number }, rMin: number, rMax: number): Pick<FleetSampleVehicle, 'home' | 'orbit'> {
  const hx = area.x + rng.next() * area.w;
  const hy = area.y + rng.next() * area.h;
  const r = rng.uniform(rMin, rMax);
  const w = rng.uniform(0.01, 0.03);
  const phase = rng.uniform(0, 2 * Math.PI);
  return { home: [r2(hx), r2(hy)], orbit: { r: r2(r), w: r3(w), phase: r3(phase) } };
}

/** serviceAt from serviceFromS; else home + r·(cos, sin)(phase + w·t), rounded to 0.01 km and clamped to the map. */
export function positionAt(v: FleetSampleVehicle, t: number, map: FleetMap): readonly [number, number] {
  if (v.serviceAt && v.serviceFromS !== undefined && t >= v.serviceFromS) return v.serviceAt;
  const a = v.orbit.phase + v.orbit.w * t;
  const x = Math.min(map.widthKm, Math.max(0, v.home[0] + v.orbit.r * Math.cos(a)));
  const y = Math.min(map.heightKm, Math.max(0, v.home[1] + v.orbit.r * Math.sin(a)));
  return [r2(x), r2(y)];
}

/** The schedule entry in force at t (last with entry t ≤ t + 1e-6). */
export function statusAt(v: FleetSampleVehicle, t: number): { status: FleetStatus; note: string } {
  let cur = v.schedule[0];
  for (const e of v.schedule) {
    if (e[0] <= t + 1e-6) cur = e;
    else break;
  }
  return cur ? { status: cur[1], note: cur[2] } : { status: 'ok', note: '' };
}

/** The nearest site of a kind (Euclidean), offset by (+0.3, +0.3) km so the dot does not cover the site glyph. */
export function nearSite(map: FleetMap, kind: FleetMap['sites'][number]['kind'], x: number, y: number): readonly [number, number] {
  let best: FleetMap['sites'][number] | null = null;
  let bd = Infinity;
  for (const s of map.sites) {
    if (s.kind !== kind) continue;
    const d = (s.x - x) ** 2 + (s.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best ? [r2(best.x + 0.3), r2(best.y + 0.3)] : [x, y];
}

export function buildFleetTrack(args: {
  title: string;
  map: FleetMap;
  sample: readonly FleetSampleVehicle[];
  times: readonly number[];
  kpiDefs?: FleetTrack['kpiDefs'];
  kpiAt?: (t: number) => Record<string, number>;
}): FleetTrack {
  const { title, map, sample, times, kpiDefs, kpiAt } = args;
  const track: FleetTrack = {
    title,
    map,
    vehicles: sample.map((s) => s.vehicle),
    frames: times.map((t) => ({
      t,
      vehicles: sample.map((v) => {
        const [x, y] = positionAt(v, t, map);
        const st = statusAt(v, t);
        return { x, y, status: st.status, note: st.note };
      }),
    })),
  };
  if (kpiDefs && kpiAt) return { ...track, kpiDefs, kpis: times.map((t) => ({ t, values: kpiAt(t) })) };
  return track;
}
