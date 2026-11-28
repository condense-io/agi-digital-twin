import { describe, expect, it, vi } from 'vitest';
import { createApiHandler, MAX_LIMIT, MAX_LOOKBACK_S, TokenBucketLimiter, type ApiRequest } from '../server/api';
import { DbError, QUERIES, type QueryName, type QueryParam, type ReadOnlyDbLike, type Row } from '../server/queries';
import { feedsPayload, fleetPayload, simPayload, vss } from './liveFixtures';

const NOW = 1_795_872_000;

interface Call {
  name: QueryName;
  params: readonly QueryParam[];
}

function fakeDb(rowsFor: (name: QueryName, params: readonly QueryParam[]) => Row[] | Promise<Row[]>) {
  const calls: Call[] = [];
  let reads = 0;
  const db: ReadOnlyDbLike = {
    async read(fn) {
      reads++;
      return fn(async (name, params = []) => {
        calls.push({ name, params });
        return rowsFor(name, params);
      });
    },
  };
  return { db, calls, reads: () => reads };
}

const fleetRows = (name: QueryName): Row[] => {
  if (name === 'fleetLatest') {
    const v = fleetPayload('V001', NOW - 3);
    return [
      {
        k: 'vss:V001',
        ts: NOW - 3,
        vehicle_id: 'V001',
        vss: { ...v.vss, 'Vehicle.Secret.Thing': 1, 'Vehicle.Speed': 54 },
        position: v.position,
        nearest_station: v.nearest_station,
        ambient_c: v.ambient_c,
        grid_outage: false,
        coolant_flow_min_1h: -0.12,
      },
      { k: 'vss:SIM-002', ts: NOW - 40, vehicle_id: 'SIM-002', vss: simPayload('SIM-002', NOW - 40).vss, position: null, nearest_station: null, ambient_c: null, grid_outage: null, coolant_flow_min_1h: null },
      { k: 'vss:../../etc', ts: NOW, vss: {} }, // malformed key: dropped
    ];
  }
  if (name === 'feedsLatest') return [{ ts: NOW - 10, payload: feedsPayload(NOW - 10) }];
  return [];
};

const get = (path: string, query: Record<string, string> = {}, extra: Partial<ApiRequest> = {}): ApiRequest => ({ method: 'GET', path, query, ...extra });
const body = (r: { body: string }) => JSON.parse(r.body) as Record<string, unknown>;

describe('live API handlers', () => {
  it('GET /api/fleet: compact projection, security headers, 2 s cache with single flight', async () => {
    let t = NOW;
    const { db, reads } = fakeDb(fleetRows);
    const handle = createApiHandler({ db, now: () => t });
    const [r, r2] = await Promise.all([handle(get('/api/fleet')), handle(get('/api/fleet/'))]);
    expect(r.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(reads()).toBe(1); // concurrent requests share one round trip
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(r.headers['Content-Type']).toMatch(/application\/json/);
    const b = body(r) as { now: number; vehicles: Record<string, unknown>[]; feeds: Record<string, unknown> };
    expect(b.now).toBe(NOW);
    expect(b.vehicles.map((v) => v.id)).toEqual(['V001', 'SIM-002']);
    const v1 = b.vehicles[0]!;
    expect(v1).toMatchObject({ sim: false, position: [12.9312, 77.5641], nearestStation: { id: 'ST4', online: true, distanceKm: 2.4 }, coolantFlowMin1h: -0.12 });
    const sig = v1.signals as Record<string, number>;
    expect(Object.keys(sig)).toHaveLength(24);
    expect(sig.speed).toBe(54);
    expect(JSON.stringify(v1)).not.toContain('Secret');
    expect(b.vehicles[1]).toMatchObject({ id: 'SIM-002', sim: true, position: null });
    expect(b.feeds).toMatchObject({ grid: { load: 0.53, outage: false }, weather: { windKmh: 4.9, ambientC: 26.7 }, edge: { bytesSaved: 3000, resolvedRatio: null } });
    // cached for 2 s, then refreshed
    await handle(get('/api/fleet'));
    expect(reads()).toBe(1);
    t += 2.5;
    await handle(get('/api/fleet'));
    expect(reads()).toBe(2);
  });

  it('GET /api/vehicles/:id returns the full latest payload; 404 when unknown', async () => {
    const { db, calls } = fakeDb((name, params) => (name === 'vehicleLatest' && params[0] === 'vss:V001' ? [{ ts: NOW - 2, payload: fleetPayload('V001', NOW - 2) }] : []));
    const handle = createApiHandler({ db, now: () => NOW });
    const r = await handle(get('/api/vehicles/V001'));
    expect(r.status).toBe(200);
    const b = body(r) as { id: string; payload: { windows: Record<string, unknown> } };
    expect(b.id).toBe('V001');
    expect(Object.keys(b.payload.windows)).toContain('Coolant.Flow');
    expect(calls).toEqual([{ name: 'vehicleLatest', params: ['vss:V001'] }]);
    expect((await handle(get('/api/vehicles/V099'))).status).toBe(404);
  });

  it('rejects malformed vehicle ids before touching the database', async () => {
    const { db, calls } = fakeDb(() => []);
    const handle = createApiHandler({ db, now: () => NOW });
    for (const id of ['V1', 'X001', 'v001', 'SIM-0001', 'V001;DROP', "V001'--", '%2e%2e', 'V001%00', '%E0%A4%A']) {
      const r = await handle(get(`/api/vehicles/${id}`));
      expect([id, r.status]).toEqual([id, 400]);
      expect((await handle(get(`/api/vehicles/${id}/telemetry`))).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
    // percent-encoded valid ids are decoded, then validated
    expect((await handle(get('/api/vehicles/SIM%2D003'))).status).toBe(404);
  });

  it('only GET is allowed: everything else is 405 with Allow: GET', async () => {
    const { db, calls } = fakeDb(fleetRows);
    const handle = createApiHandler({ db, now: () => NOW });
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const r = await handle({ method, path: '/api/fleet', query: {} });
      expect(r.status).toBe(405);
      expect(r.headers.Allow).toBe('GET');
      expect(r.headers['Cache-Control']).toBe('no-store');
    }
    expect(calls).toHaveLength(0);
    expect((await handle(get('/api/audit'))).status).toBe(404);
    expect((await handle(get('/api/nope'))).status).toBe(404);
  });

  it('telemetry: since / limit are clamped, bad numbers rejected, rows come back oldest first', async () => {
    const { db, calls } = fakeDb((name) =>
      name === 'vehicleTelemetry'
        ? [
            { ts: NOW - 10, vss: { ...vss(), 'Vehicle.Speed': 50, extra: 'x' } },
            { ts: NOW - 20, vss: vss({ 'Vehicle.Speed': 40 }) },
          ]
        : [],
    );
    const handle = createApiHandler({ db, now: () => NOW });
    const r = await handle(get('/api/vehicles/V001/telemetry', { limit: '20' }));
    expect(r.status).toBe(200);
    const b = body(r) as { rows: { ts: number; vss: Record<string, number> }[]; since: number; limit: number };
    expect(b.rows.map((x) => x.ts)).toEqual([NOW - 20, NOW - 10]);
    expect(b.rows[1]!.vss['Vehicle.Speed']).toBe(50);
    expect(Object.keys(b.rows[1]!.vss)).not.toContain('extra');
    expect(b.limit).toBe(20);
    expect(b.since).toBe(NOW - 3600);
    expect(calls[0]).toEqual({ name: 'vehicleTelemetry', params: ['V001', NOW - 3600, 20] });

    await handle(get('/api/vehicles/V001/telemetry', { limit: '999999999', since: '0' }));
    expect(calls[1]!.params).toEqual(['V001', NOW - MAX_LOOKBACK_S, MAX_LIMIT]);
    await handle(get('/api/vehicles/V001/telemetry', { limit: '-5', since: String(NOW + 5000) }));
    expect(calls[2]!.params).toEqual(['V001', NOW, 1]);
    await handle(get('/api/vehicles/V001/telemetry', { limit: '7.9', since: '1.795871e9' }));
    expect(calls[3]!.params).toEqual(['V001', NOW - 1000, 7]); // exponent notation accepted, limit floored
    const bad: Record<string, string>[] = [{ limit: 'abc' }, { since: 'now' }, { limit: '1e999' }, { since: '12;DROP' }, { limit: '1'.repeat(40) }];
    for (const q of bad) {
      expect((await handle(get('/api/vehicles/V001/telemetry', q))).status).toBe(400);
    }
    expect(calls).toHaveLength(4);
  });

  it('events: default window and clamping; payloads pass through for generic rendering', async () => {
    const { db, calls } = fakeDb((name) =>
      name === 'events' ? [{ id: '966', ts: NOW - 30, topic: 'cloud.fleet', kind: 'feeds', vehicle_id: null, payload: { grid: { load: 0.5 } } }] : [],
    );
    const handle = createApiHandler({ db, now: () => NOW });
    const r = await handle(get('/api/events'));
    const b = body(r) as { events: Record<string, unknown>[]; limit: number };
    expect(b.limit).toBe(50);
    expect(b.events[0]).toEqual({ id: '966', ts: NOW - 30, topic: 'cloud.fleet', kind: 'feeds', vehicleId: null, payload: { grid: { load: 0.5 } } });
    expect(calls[0]).toEqual({ name: 'events', params: [NOW - MAX_LOOKBACK_S, 50] });
    await handle(get('/api/events', { limit: '5000' }));
    expect(calls[1]!.params[1]).toBe(MAX_LIMIT);
  });

  it('errors are generic: no SQL, stack traces or connection details leak', async () => {
    const secret = 'postgresql://owner:npg_s3cret@db.example.invalid/neondb?sslmode=require';
    const boom = createApiHandler({
      db: {
        read: async () => {
          throw new Error(`connect failed for ${secret} at SELECT * FROM latest`);
        },
      },
      now: () => NOW,
    });
    const r = await boom(get('/api/fleet'));
    expect(r.status).toBe(500);
    expect(r.body).not.toMatch(/postgres|npg_|owner|SELECT|FROM|latest|stack|Error:|\bat\b|example\.invalid/i);
    expect(body(r)).toEqual({ error: 'internal', message: 'Internal error.' });

    const down = createApiHandler({ db: { read: async () => Promise.reject(new DbError('db_unavailable')) }, now: () => NOW });
    const d = await down(get('/api/vehicles/V001'));
    expect(d.status).toBe(503);
    expect(d.headers['Retry-After']).toBe('5');

    const none = createApiHandler({ db: null, now: () => NOW });
    expect((await none(get('/api/fleet'))).status).toBe(503);
  });

  it('rate limits per client with a token bucket', async () => {
    let ms = 0;
    const limiter = new TokenBucketLimiter(3, 1, () => ms);
    const { db } = fakeDb(fleetRows);
    const handle = createApiHandler({ db, now: () => NOW, limiter });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await handle(get('/api/fleet', {}, { ip: '10.0.0.1' }))).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    const limited = await handle(get('/api/fleet', {}, { ip: '10.0.0.1' }));
    expect(limited.headers['Retry-After']).toBe('1');
    expect((await handle(get('/api/fleet', {}, { ip: '10.0.0.2' }))).status).toBe(200); // other clients unaffected
    ms += 1000;
    expect((await handle(get('/api/fleet', {}, { ip: '10.0.0.1' }))).status).toBe(200); // refilled
  });

  it('the SQL allow-list is parameterised SELECTs only and never touches audit', () => {
    for (const [name, sql] of Object.entries(QUERIES)) {
      expect([name, /^\s*SELECT\s/i.test(sql)]).toEqual([name, true]);
      expect(sql).not.toMatch(/\baudit\b|;|\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|TRUNCATE|COPY)\b/i);
    }
    expect(QUERIES.vehicleTelemetry).toMatch(/\$1.*\$2.*\$3/s);
    expect(QUERIES.vehicleLatest).toContain('$1');
  });
});

// ── the pg pool wrapper, with the driver mocked ──

const pgState = vi.hoisted(() => ({
  log: [] as string[],
  config: null as Record<string, unknown> | null,
  failOn: null as string | null,
  released: [] as unknown[],
}));

vi.mock('pg', () => {
  class FakeClient {
    query(q: string | { text: string; values?: unknown[] }) {
      const text = typeof q === 'string' ? q : q.text;
      pgState.log.push(text.replace(/\s+/g, ' ').trim());
      if (pgState.failOn && text.includes(pgState.failOn)) return Promise.reject(Object.assign(new Error('boom postgresql://u:p@h/db'), { code: '57014' }));
      return Promise.resolve({ rows: [{ ok: 1 }] });
    }
    release(arg?: unknown) {
      pgState.released.push(arg);
    }
  }
  const client = new FakeClient();
  class Pool {
    constructor(cfg: Record<string, unknown>) {
      pgState.config = cfg;
    }
    on() {
      return this;
    }
    connect() {
      return Promise.resolve(client);
    }
    end() {
      return Promise.resolve();
    }
  }
  return { default: { Pool } };
});

describe('read-only database wrapper', () => {
  it('enforces read-only per connection and per transaction, with the pool limits', async () => {
    const { createReadOnlyDb } = await import('../server/db');
    const db = createReadOnlyDb('postgresql://example.invalid/db');
    expect(pgState.config).toMatchObject({ max: 3, idleTimeoutMillis: 30_000, statement_timeout: 8_000 });
    pgState.log.length = 0;
    const rows = await db.read((q) => q('vehicleLatest', ['vss:V001']));
    expect(rows).toEqual([{ ok: 1 }]);
    expect(pgState.log).toEqual([
      'SET default_transaction_read_only = on',
      'BEGIN READ ONLY',
      'SET LOCAL statement_timeout = 8000',
      'SELECT ts, payload FROM latest WHERE k = $1',
      'COMMIT',
    ]);
    // the per-connection SET runs once per pooled client
    pgState.log.length = 0;
    await db.read((q) => q('feedsLatest'));
    expect(pgState.log[0]).toBe('BEGIN READ ONLY');
    // failures roll back and surface only a category
    pgState.log.length = 0;
    pgState.failOn = 'FROM telemetry';
    const err = await db.read((q) => q('vehicleTelemetry', ['V001', NOW, 10])).catch((e: unknown) => e);
    pgState.failOn = null;
    expect(err).toBeInstanceOf(DbError);
    expect((err as DbError).code).toBe('db_timeout');
    expect(String((err as Error).message)).toBe('db_timeout');
    expect(pgState.log.at(-1)).toBe('ROLLBACK');
    // parameters are type-checked before they reach the driver
    const bad = await db.read((q) => q('vehicleLatest', [{} as unknown as string])).catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(DbError);
    await db.close();
  });
});
