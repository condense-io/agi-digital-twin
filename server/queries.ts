/**
 * The ONLY SQL the live API can run: fixed, parameterised SELECT statements, looked up by name.
 * No string building, no user-supplied SQL; user input only ever travels as bound parameters ($1…).
 * The `audit` table is deliberately never referenced.
 */
export const QUERIES = {
  /** Every vehicle's latest sample, compact projection (the 24 signals are sanitised again in JS). */
  fleetLatest: `
    SELECT k,
           ts,
           payload->>'vehicle_id' AS vehicle_id,
           payload->'vss' AS vss,
           payload->'position' AS position,
           payload->'nearest_station' AS nearest_station,
           payload->'ambient_c' AS ambient_c,
           payload->'grid_outage' AS grid_outage,
           CASE WHEN jsonb_typeof(payload #> '{windows,Coolant.Flow,1h,min}') = 'number'
                THEN (payload #>> '{windows,Coolant.Flow,1h,min}')::float8 END AS coolant_flow_min_1h
      FROM latest
     WHERE k LIKE 'vss:%'
     ORDER BY k
     LIMIT 1000`,
  /** The fleet-wide feeds snapshot (grid, weather, edge counters). */
  feedsLatest: `SELECT ts, payload FROM latest WHERE k = 'feeds'`,
  /** One vehicle's latest full payload; $1 = 'vss:<id>'. */
  vehicleLatest: `SELECT ts, payload FROM latest WHERE k = $1`,
  /** One vehicle's history, newest first; $1 = id, $2 = since (epoch s), $3 = limit. */
  vehicleTelemetry: `SELECT ts, vss FROM telemetry WHERE vehicle_id = $1 AND ts >= $2 ORDER BY ts DESC LIMIT $3`,
  /** Fleet events, newest first; $1 = since (epoch s), $2 = limit. */
  events: `SELECT id::text AS id, ts, topic, kind, vehicle_id, payload FROM events WHERE ts >= $1 ORDER BY ts DESC LIMIT $2`,
} as const;

export type QueryName = keyof typeof QUERIES;
export type QueryParam = string | number;
export type Row = Record<string, unknown>;
/** Runs one allow-listed query inside the current read-only transaction. */
export type QueryRunner = (name: QueryName, params?: readonly QueryParam[]) => Promise<Row[]>;

/** What the API needs from the database: read-only transactions over allow-listed queries. */
export interface ReadOnlyDbLike {
  read<T>(fn: (q: QueryRunner) => Promise<T>): Promise<T>;
}

/** Error categories the API maps to responses. Never carries SQL, stack traces or connection details. */
export type DbErrorCode = 'db_unavailable' | 'db_timeout' | 'db_error';

export class DbError extends Error {
  constructor(readonly code: DbErrorCode) {
    super(code);
    this.name = 'DbError';
  }
}

// Belt and braces: every allow-listed statement is a single SELECT.
for (const [name, sql] of Object.entries(QUERIES)) {
  const s = sql.trim();
  if (!/^SELECT\s/i.test(s) || s.includes(';') || /\baudit\b/i.test(s)) throw new Error(`query ${name} is not an allowed read-only SELECT`);
}
