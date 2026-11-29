/** Pure map model: fleet snapshot + route events -> SVG-ready geometry. No map library; equirectangular with cos(lat) scaling. */
import { VSS } from '@/core/live/vss';
import type { EventsPage, FleetSnapshot } from '@/data/live/types';

export interface Pt { x: number; y: number }
export interface MapVehicle extends Pt { id: string; soc: number | null }
export interface MapStation extends Pt { id: string; online: boolean | null }
export interface MapRoute {
  vehicleId: string; station: string | null; ok: boolean; distanceKm: number | null; etaMin: number | null;
  reason: string; line: [Pt, Pt] | null; alternatives: [Pt, Pt][];
}
export interface MapModel { w: number; h: number; vehicles: MapVehicle[]; stations: MapStation[]; routes: MapRoute[] }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

export function buildMap(fleet: FleetSnapshot | null, events: EventsPage | null, w = 900, h = 560, pad = 40): MapModel {
  const cars = (fleet?.vehicles ?? []).filter((v) => v.position);
  const sts = fleet?.feeds?.grid?.stations ?? [];
  const lats = [...cars.map((v) => v.position![0]), ...sts.map((s) => s.lat)];
  const lons = [...cars.map((v) => v.position![1]), ...sts.map((s) => s.lon)];
  if (!lats.length) return { w, h, vehicles: [], stations: [], routes: [] };
  const [la0, la1, lo0, lo1] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const k = Math.cos((((la0 + la1) / 2) * Math.PI) / 180);
  const spanX = Math.max((lo1 - lo0) * k, 1e-4), spanY = Math.max(la1 - la0, 1e-4);
  const s = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const at = (lat: number, lon: number): Pt => ({ x: pad + (lon - lo0) * k * s, y: h - pad - (lat - la0) * s });
  const sp = new Map(sts.map((st) => [st.id, at(st.lat, st.lon)]));
  const cp = new Map(cars.map((v) => [v.id, at(v.position![0], v.position![1])]));
  // newest route event per vehicle (events are newest first)
  const seen = new Set<string>();
  const routes: MapRoute[] = [];
  for (const e of events?.events ?? []) {
    if (e.kind !== 'route' || !e.vehicleId || seen.has(e.vehicleId)) continue;
    seen.add(e.vehicleId);
    const p = rec(e.payload), ok = p.ok === true, pick = rec(ok ? p.choice : (p.nearest as unknown[] | undefined)?.[0]);
    const from = cp.get(e.vehicleId), st = typeof pick.station === 'string' ? pick.station : null;
    const to = st ? sp.get(st) : undefined;
    const alts = (Array.isArray(p.alternatives) ? p.alternatives : []).map((a) => sp.get(String(rec(a).station))).filter((t): t is Pt => !!t);
    routes.push({ vehicleId: e.vehicleId, station: st, ok, distanceKm: num(pick.distance_km), etaMin: num(pick.eta_min),
      reason: typeof p.reason === 'string' ? p.reason : '', line: from && to ? [from, to] : null, alternatives: from ? alts.map((t) => [from, t]) : [] });
  }
  return {
    w, h,
    vehicles: cars.map((v) => ({ id: v.id, soc: num(v.vss[VSS.soc]), ...cp.get(v.id)! })),
    stations: sts.map((st) => ({ id: st.id, online: st.online, ...sp.get(st.id)! })),
    routes,
  };
}
