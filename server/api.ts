/**
 * Live-data API handlers, framework-agnostic: `(req: {method, path, query, ip?}) → {status, headers, body}`.
 * Mounted on the Vite dev / preview servers by ./vitePlugin; the same handler can later be wrapped in
 * a Cloud Function (map the platform request to ApiRequest and write ApiResponse back).
 *
 *   GET /api/fleet                                   all vehicles' latest (compact) + feeds, cached 2 s
 *   GET /api/vehicles/:id                            one vehicle's latest full payload
 *   GET /api/vehicles/:id/telemetry?since=&limit=    history, oldest first
 *   GET /api/events?since=&limit=                    fleet events, newest first
 *
 * Every other method → 405. Ids must match ^(V\d{3}|SIM-\d{3})$; `limit` is clamped to 1…2000 and
 * `since` (epoch s) to the last 12 h. Errors are generic JSON ({error, message}): never SQL, stack
 * traces or connection details. Every response carries Cache-Control: no-store and nosniff.
 */
import { VEHICLE_ID_RE, compactVss, isSimId, pickVss, type VssCompact, type VssValues } from '../src/core/live/vss';
import { DbError, type ReadOnlyDbLike, type Row } from './queries';

export interface ApiRequest {
  method: string;
  /** URL path without the query string, e.g. '/api/vehicles/V001/telemetry'. */
  path: string;
  /** First value of each query parameter. */
  query: Readonly<Record<string, string | undefined>>;
  /** Client address, for rate limiting (omit to skip the limiter). */
  ip?: string;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface ApiDeps {
  /** null = no database configured (every data route answers 503). */
  db: ReadOnlyDbLike | null;
  /** Current time, epoch seconds (injectable for tests). */
  now?: () => number;
  limiter?: TokenBucketLimiter;
  fleetCacheMs?: number;
  /** Called with a generic error category when a request fails (for server logs; no details). */
  onError?: (code: string) => void;
}

export const MAX_LIMIT = 2000;
export const MAX_LOOKBACK_S = 12 * 3600;
export const FLEET_CACHE_MS = 2000;
export const DEFAULT_TELEMETRY_LIMIT = 500;
export const DEFAULT_TELEMETRY_LOOKBACK_S = 3600;
export const DEFAULT_EVENTS_LIMIT = 50;

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
};

const MESSAGES = {
  bad_request: 'The request is invalid.',
  not_found: 'Not found.',
  method_not_allowed: 'Only GET is supported.',
  rate_limited: 'Too many requests; slow down.',
  unavailable: 'Live data is temporarily unavailable.',
  internal: 'Internal error.',
} as const;
type ErrorCode = keyof typeof MESSAGES;

function json(status: number, body: unknown, extra: Record<string, string> = {}): ApiResponse {
  return { status, headers: { ...SECURITY_HEADERS, ...extra }, body: JSON.stringify(body) };
}

function fail(status: number, error: ErrorCode, detail?: string, extra: Record<string, string> = {}): ApiResponse {
  return json(status, detail ? { error, message: MESSAGES[error], detail } : { error, message: MESSAGES[error] }, extra);
}

// ── rate limiting ──

/** A token bucket per client key (IP). Local-dev protection against runaway polling loops. */
export class TokenBucketLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    readonly capacity = 40,
    readonly refillPerS = 10,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  take(key: string): { ok: true } | { ok: false; retryAfterS: number } {
    const now = this.clock();
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= 5000) this.prune(now);
      b = { tokens: this.capacity, at: now };
      this.buckets.set(key, b);
    }
    b.tokens = Math.min(this.capacity, b.tokens + (Math.max(0, now - b.at) / 1000) * this.refillPerS);
    b.at = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { ok: true };
    }
    return { ok: false, retryAfterS: Math.max(1, Math.ceil((1 - b.tokens) / this.refillPerS)) };
  }

  private prune(now: number) {
    for (const [k, b] of this.buckets) if (now - b.at > 10 * 60_000) this.buckets.delete(k);
    if (this.buckets.size >= 5000) this.buckets.clear();
  }
}

// ── parameter parsing ──

const NUM_RE = /^-?\d{1,16}(\.\d{1,9})?([eE][+-]?\d{1,3})?$/;

/** undefined = absent, null = present but invalid. */
function parseNum(raw: string | undefined): number | undefined | null {
  if (raw === undefined || raw === '') return undefined;
  if (raw.length > 32 || !NUM_RE.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseLimit(raw: string | undefined, dflt: number): number | null {
  const n = parseNum(raw);
  if (n === null) return null;
  if (n === undefined) return dflt;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(n)));
}

function parseSince(raw: string | undefined, now: number, dflt: number): number | null {
  const n = parseNum(raw);
  if (n === null) return null;
  const v = n === undefined ? dflt : n;
  return Math.min(now, Math.max(now - MAX_LOOKBACK_S, v));
}

function decodeId(seg: string): string | null {
  let id: string;
  try {
    id = decodeURIComponent(seg);
  } catch {
    return null;
  }
  return VEHICLE_ID_RE.test(id) ? id : null;
}

// ── projections (defensive: the producer's JSON is untrusted input too) ──

const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const shortStr = (v: unknown, max = 32): string | null => (typeof v === 'string' && v.length <= max ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const STATION_ID_RE = /^[A-Za-z0-9_-]{1,16}$/;

function position(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const lat = fin(v[0]);
  const lon = fin(v[1]);
  return lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

export interface FleetVehicleOut {
  id: string;
  ts: number;
  sim: boolean;
  position: [number, number] | null;
  nearestStation: { id: string; online: boolean | null; distanceKm: number | null } | null;
  ambientC: number | null;
  gridOutage: boolean | null;
  coolantFlowMin1h: number | null;
  /** The 24 signals under their short keys (speed, accelLat, soc, …; see src/core/live/vss.ts). */
  signals: VssCompact;
}

export interface StationOut {
  id: string;
  lat: number;
  lon: number;
  ports: number | null;
  online: boolean | null;
}

export interface FeedsOut {
  ts: number | null;
  grid: { ts: number | null; load: number | null; outage: boolean | null; stations: StationOut[] } | null;
  weather: { source: string | null; windKmh: number | null; ambientC: number | null } | null;
  edge: {
    escalated: number | null;
    bytesSent: number | null;
    bytesSaved: number | null;
    edgeResolved: number | null;
    bytesBaseline: number | null;
    resolvedRatio: number | null;
  } | null;
}

export function projectVehicle(row: Row): FleetVehicleOut | null {
  const k = typeof row.k === 'string' ? row.k : '';
  const id = k.startsWith('vss:') ? k.slice(4) : '';
  const ts = fin(row.ts);
  if (!VEHICLE_ID_RE.test(id) || ts === null) return null;
  const ns = obj(row.nearest_station);
  const nsId = ns ? shortStr(ns.id, 16) : null;
  return {
    id,
    ts,
    sim: isSimId(id),
    position: position(row.position),
    nearestStation: ns && nsId && STATION_ID_RE.test(nsId) ? { id: nsId, online: bool(ns.online), distanceKm: fin(ns.distance_km) } : null,
    ambientC: fin(row.ambient_c),
    gridOutage: bool(row.grid_outage),
    coolantFlowMin1h: fin(row.coolant_flow_min_1h),
    signals: compactVss(pickVss(row.vss)),
  };
}

export function projectFeeds(row: Row): FeedsOut | null {
  const p = obj(row.payload);
  if (!p) return null;
  const grid = obj(p.grid);
  const weather = obj(p.weather);
  const edge = obj(p.edge_counters);
  const stations: StationOut[] = [];
  if (grid && Array.isArray(grid.stations)) {
    for (const raw of grid.stations.slice(0, 64)) {
      const s = obj(raw);
      const id = s ? shortStr(s.id, 16) : null;
      const lat = s ? fin(s.lat) : null;
      const lon = s ? fin(s.lon) : null;
      if (!s || !id || !STATION_ID_RE.test(id) || lat === null || lon === null) continue;
      stations.push({ id, lat, lon, ports: fin(s.ports), online: bool(s.online) });
    }
  }
  return {
    ts: fin(p.ts) ?? fin(row.ts),
    grid: grid ? { ts: fin(grid.ts), load: fin(grid.load), outage: bool(grid.outage), stations } : null,
    weather: weather ? { source: shortStr(weather.source), windKmh: fin(weather.wind_kmh), ambientC: fin(weather.ambient_c) } : null,
    edge: edge
      ? {
          escalated: fin(edge.escalated),
          bytesSent: fin(edge.bytes_sent),
          bytesSaved: fin(edge.bytes_saved),
          edgeResolved: fin(edge.edge_resolved),
          bytesBaseline: fin(edge.bytes_baseline),
          resolvedRatio: fin(edge.resolved_ratio),
        }
      : null,
  };
}

interface FleetData {
  vehicles: FleetVehicleOut[];
  feeds: FeedsOut | null;
}

// ── handler ──

const ROUTE_VEHICLE = /^\/api\/vehicles\/([^/]+)$/;
const ROUTE_TELEMETRY = /^\/api\/vehicles\/([^/]+)\/telemetry$/;

export function createApiHandler(deps: ApiDeps): (req: ApiRequest) => Promise<ApiResponse> {
  const now = deps.now ?? (() => Date.now() / 1000);
  const limiter = deps.limiter ?? new TokenBucketLimiter();
  const cacheMs = deps.fleetCacheMs ?? FLEET_CACHE_MS;
  let fleetCache: { at: number; data: FleetData } | null = null;
  let fleetInflight: Promise<FleetData> | null = null;

  const loadFleet = (db: ReadOnlyDbLike): Promise<FleetData> => {
    const t = now() * 1000;
    if (fleetCache && t - fleetCache.at < cacheMs) return Promise.resolve(fleetCache.data);
    // single flight: concurrent requests (many tabs) share one database round trip
    fleetInflight ??= db
      .read(async (q) => ({ vehicles: await q('fleetLatest'), feeds: await q('feedsLatest') }))
      .then(({ vehicles, feeds }) => {
        const data: FleetData = {
          vehicles: vehicles.map(projectVehicle).filter((v): v is FleetVehicleOut => v !== null),
          feeds: feeds[0] ? projectFeeds(feeds[0]) : null,
        };
        fleetCache = { at: now() * 1000, data };
        return data;
      })
      .finally(() => {
        fleetInflight = null;
      });
    return fleetInflight;
  };

  async function route(req: ApiRequest, db: ReadOnlyDbLike): Promise<ApiResponse> {
    const path = req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
    const t = now();

    if (path === '/api/fleet') {
      const data = await loadFleet(db);
      return json(200, { now: t, vehicles: data.vehicles, feeds: data.feeds });
    }

    if (path === '/api/events') {
      const since = parseSince(req.query.since, t, t - MAX_LOOKBACK_S);
      const limit = parseLimit(req.query.limit, DEFAULT_EVENTS_LIMIT);
      if (since === null || limit === null) return fail(400, 'bad_request', 'since and limit must be numbers');
      const rows = await db.read((q) => q('events', [since, limit]));
      const events = rows.map((r) => ({
        id: String(r.id ?? ''),
        ts: fin(r.ts),
        topic: typeof r.topic === 'string' ? r.topic : null,
        kind: typeof r.kind === 'string' ? r.kind : null,
        vehicleId: typeof r.vehicle_id === 'string' ? r.vehicle_id : null,
        payload: r.payload ?? null,
      }));
      return json(200, { now: t, since, limit, events });
    }

    const tm = ROUTE_TELEMETRY.exec(path);
    if (tm) {
      const id = decodeId(tm[1]!);
      if (!id) return fail(400, 'bad_request', 'invalid vehicle id');
      const since = parseSince(req.query.since, t, t - DEFAULT_TELEMETRY_LOOKBACK_S);
      const limit = parseLimit(req.query.limit, DEFAULT_TELEMETRY_LIMIT);
      if (since === null || limit === null) return fail(400, 'bad_request', 'since and limit must be numbers');
      const rows = await db.read((q) => q('vehicleTelemetry', [id, since, limit]));
      const out: { ts: number; vss: VssValues }[] = [];
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i]!;
        const ts = fin(r.ts);
        if (ts !== null) out.push({ ts, vss: pickVss(r.vss) });
      }
      return json(200, { now: t, id, since, limit, rows: out });
    }

    const vm = ROUTE_VEHICLE.exec(path);
    if (vm) {
      const id = decodeId(vm[1]!);
      if (!id) return fail(400, 'bad_request', 'invalid vehicle id');
      const rows = await db.read((q) => q('vehicleLatest', [`vss:${id}`]));
      const row = rows[0];
      const payload = row ? obj(row.payload) : null;
      if (!row || !payload) return fail(404, 'not_found', 'unknown vehicle');
      return json(200, { now: t, id, ts: fin(row.ts), payload });
    }

    return fail(404, 'not_found');
  }

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    try {
      if (req.ip !== undefined) {
        const r = limiter.take(req.ip);
        if (!r.ok) return fail(429, 'rate_limited', undefined, { 'Retry-After': String(r.retryAfterS) });
      }
      if (req.method !== 'GET') return fail(405, 'method_not_allowed', undefined, { Allow: 'GET' });
      if (!deps.db) {
        deps.onError?.('not_configured');
        return fail(503, 'unavailable', undefined, { 'Retry-After': '30' });
      }
      return await route(req, deps.db);
    } catch (err) {
      const code = err instanceof DbError ? err.code : 'internal';
      deps.onError?.(code);
      if (code === 'db_unavailable' || code === 'db_timeout') return fail(503, 'unavailable', undefined, { 'Retry-After': '5' });
      return fail(500, 'internal');
    }
  };
}
