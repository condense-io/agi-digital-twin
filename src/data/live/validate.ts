/**
 * Hand-written runtime validators for the live API responses (no schema library: zod was removed to
 * keep route chunks small). Required fields must be present and well-typed or the whole response is
 * rejected with a LiveValidationError naming the path; optional fields degrade to null; unknown fields
 * are dropped; signal maps keep only the 24 known VSS signals with finite values.
 */
import { VEHICLE_ID_RE, expandVss, pickVss } from '@/core/live/vss';
import type {
  EventsPage,
  FeedsSnapshot,
  FleetSnapshot,
  FleetVehicle,
  LiveEvent,
  NearestStation,
  Station,
  TelemetryPage,
  TelemetryRow,
  VehicleLatest,
  WindowStats,
} from './types';

export class LiveValidationError extends Error {
  constructor(readonly path: string) {
    super(`invalid live data at ${path}`);
    this.name = 'LiveValidationError';
  }
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const str = (v: unknown, max = 64): string | null => (typeof v === 'string' && v.length <= max ? v : null);

function reqObj(v: unknown, path: string): Obj {
  if (!isObj(v)) throw new LiveValidationError(path);
  return v;
}
function reqNum(v: unknown, path: string): number {
  const n = fin(v);
  if (n === null) throw new LiveValidationError(path);
  return n;
}
function reqArr(v: unknown, path: string, max = 5000): unknown[] {
  if (!Array.isArray(v) || v.length > max) throw new LiveValidationError(path);
  return v;
}
function reqId(v: unknown, path: string): string {
  if (typeof v !== 'string' || !VEHICLE_ID_RE.test(v)) throw new LiveValidationError(path);
  return v;
}

const STATION_ID_RE = /^[A-Za-z0-9_-]{1,16}$/;

export function parsePosition(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const lat = fin(v[0]);
  const lon = fin(v[1]);
  return lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

/** Accepts both the API's camelCase projection and the producer's raw snake_case object. */
export function parseNearestStation(v: unknown): NearestStation | null {
  if (!isObj(v)) return null;
  const id = str(v.id, 16);
  if (!id || !STATION_ID_RE.test(id)) return null;
  return { id, online: bool(v.online), distanceKm: fin(v.distanceKm ?? v.distance_km) };
}

function parseStation(v: unknown): Station | null {
  if (!isObj(v)) return null;
  const id = str(v.id, 16);
  const lat = fin(v.lat);
  const lon = fin(v.lon);
  if (!id || !STATION_ID_RE.test(id) || lat === null || lon === null) return null;
  return { id, lat, lon, ports: fin(v.ports), online: bool(v.online) };
}

export function parseFeeds(v: unknown): FeedsSnapshot | null {
  if (!isObj(v)) return null;
  const grid = isObj(v.grid) ? v.grid : null;
  const weather = isObj(v.weather) ? v.weather : null;
  const edge = isObj(v.edge) ? v.edge : null;
  const stations = grid && Array.isArray(grid.stations) ? grid.stations.slice(0, 64).map(parseStation).filter((s): s is Station => s !== null) : [];
  return {
    ts: fin(v.ts),
    grid: grid ? { ts: fin(grid.ts), load: fin(grid.load), outage: bool(grid.outage), stations } : null,
    weather: weather ? { source: str(weather.source, 32), windKmh: fin(weather.windKmh), ambientC: fin(weather.ambientC) } : null,
    edge: edge
      ? {
          escalated: fin(edge.escalated),
          bytesSent: fin(edge.bytesSent),
          bytesSaved: fin(edge.bytesSaved),
          edgeResolved: fin(edge.edgeResolved),
          bytesBaseline: fin(edge.bytesBaseline),
          resolvedRatio: fin(edge.resolvedRatio),
        }
      : null,
  };
}

function parseFleetVehicle(v: unknown, path: string): FleetVehicle {
  const o = reqObj(v, path);
  const id = reqId(o.id, `${path}.id`);
  return {
    id,
    ts: reqNum(o.ts, `${path}.ts`),
    sim: o.sim === true || id.startsWith('SIM-'),
    position: parsePosition(o.position),
    nearestStation: parseNearestStation(o.nearestStation),
    ambientC: fin(o.ambientC),
    gridOutage: bool(o.gridOutage),
    coolantFlowMin1h: fin(o.coolantFlowMin1h),
    vss: expandVss(o.signals),
  };
}

export function parseFleet(v: unknown): FleetSnapshot {
  const o = reqObj(v, '$');
  const now = reqNum(o.now, '$.now');
  const list = reqArr(o.vehicles, '$.vehicles', 2000);
  const seen = new Set<string>();
  const vehicles: FleetVehicle[] = [];
  list.forEach((x, i) => {
    const veh = parseFleetVehicle(x, `$.vehicles[${i}]`);
    if (!seen.has(veh.id)) {
      seen.add(veh.id);
      vehicles.push(veh);
    }
  });
  return { now, vehicles, feeds: parseFeeds(o.feeds) };
}

function parseWindow(v: unknown): WindowStats | undefined {
  if (!isObj(v)) return undefined;
  return { n: fin(v.n), min: fin(v.min), max: fin(v.max), mean: fin(v.mean), slopePerS: fin(v.slope_per_s ?? v.slopePerS) };
}

export function parseWindows(v: unknown): VehicleLatest['windows'] {
  const out: VehicleLatest['windows'] = {};
  if (!isObj(v)) return out;
  for (const [name, w] of Object.entries(v).slice(0, 32)) {
    if (!/^[A-Za-z0-9_.-]{1,48}$/.test(name) || !isObj(w)) continue;
    const h = parseWindow(w['1h']);
    const m = parseWindow(w['5m']);
    out[name] = { ...(h ? { '1h': h } : {}), ...(m ? { '5m': m } : {}) };
  }
  return out;
}

/** `/api/vehicles/:id` → `{ now, id, ts, payload }` with the producer's raw payload. */
export function parseVehicle(v: unknown): VehicleLatest {
  const o = reqObj(v, '$');
  const now = reqNum(o.now, '$.now');
  const id = reqId(o.id, '$.id');
  const p = reqObj(o.payload, '$.payload');
  const ts = fin(o.ts) ?? reqNum(p.ts, '$.payload.ts');
  const edge = isObj(p.edge) ? p.edge : null;
  return {
    now,
    id,
    ts,
    vss: pickVss(p.vss),
    position: parsePosition(p.position),
    nearestStation: parseNearestStation(p.nearest_station),
    ambientC: fin(p.ambient_c),
    gridOutage: bool(p.grid_outage),
    edge: edge ? { rb: fin(edge.rb), cap: fin(edge.cap), ignored: Array.isArray(edge.ignored) ? edge.ignored.length : 0 } : null,
    windows: parseWindows(p.windows),
  };
}

export function parseTelemetry(v: unknown): TelemetryPage {
  const o = reqObj(v, '$');
  const rows: TelemetryRow[] = [];
  reqArr(o.rows, '$.rows', 5000).forEach((r, i) => {
    const row = reqObj(r, `$.rows[${i}]`);
    rows.push({ ts: reqNum(row.ts, `$.rows[${i}].ts`), vss: pickVss(row.vss) });
  });
  rows.sort((a, b) => a.ts - b.ts);
  return { now: reqNum(o.now, '$.now'), id: reqId(o.id, '$.id'), since: reqNum(o.since, '$.since'), limit: reqNum(o.limit, '$.limit'), rows };
}

export function parseEvents(v: unknown): EventsPage {
  const o = reqObj(v, '$');
  const events: LiveEvent[] = [];
  reqArr(o.events, '$.events', 5000).forEach((e, i) => {
    const ev = reqObj(e, `$.events[${i}]`);
    const vid = str(ev.vehicleId, 16);
    events.push({
      id: str(ev.id, 32) ?? String(i),
      ts: reqNum(ev.ts, `$.events[${i}].ts`),
      topic: str(ev.topic) ?? 'unknown',
      kind: str(ev.kind) ?? 'unknown',
      vehicleId: vid && VEHICLE_ID_RE.test(vid) ? vid : null,
      payload: ev.payload ?? null,
    });
  });
  return { now: reqNum(o.now, '$.now'), since: reqNum(o.since, '$.since'), limit: reqNum(o.limit, '$.limit'), events };
}
