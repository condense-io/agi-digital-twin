/**
 * Read-only access to the team ops database. Node-only: loaded lazily by server/vitePlugin.ts and
 * never imported from src/** (the client bundle must not contain any of this).
 *
 * The configured login is owner-level, so read-only is enforced here, in layers:
 *   1. every pooled connection runs `SET default_transaction_read_only = on` before its first use;
 *   2. every request runs inside `BEGIN READ ONLY … COMMIT`, with `SET LOCAL statement_timeout`;
 *   3. only the allow-listed, parameterised SELECTs in ./queries can be executed.
 * Pool: max 3 connections, 30 s idle timeout, 8 s statement timeout (plus a client-side backstop).
 *
 * The connection string is used for the pool only: it is never logged, echoed or returned, and errors
 * leave this module as a bare DbError code.
 */
import pg from 'pg';
import { DbError, QUERIES, type QueryName, type QueryParam, type QueryRunner, type ReadOnlyDbLike, type Row } from './queries';

export const POOL_MAX = 3;
export const IDLE_TIMEOUT_MS = 30_000;
export const STATEMENT_TIMEOUT_MS = 8_000;

export interface ReadOnlyDb extends ReadOnlyDbLike {
  close(): Promise<void>;
}

/** Map any driver / network error to a generic category (nothing from the original error survives). */
function categorize(err: unknown): DbError {
  if (err instanceof DbError) return err;
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
  if (code === '57014') return new DbError('db_timeout'); // query_canceled (statement_timeout)
  if (/^(ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|08)/.test(code)) return new DbError('db_unavailable');
  const msg = err instanceof Error ? err.message : '';
  if (/timeout/i.test(msg)) return new DbError('db_timeout');
  if (/terminat|connect/i.test(msg)) return new DbError('db_unavailable');
  return new DbError('db_error');
}

function checkParams(params: readonly QueryParam[]): unknown[] {
  return params.map((p) => {
    if (typeof p === 'string' && p.length <= 64) return p;
    if (typeof p === 'number' && Number.isFinite(p)) return p;
    throw new DbError('db_error');
  });
}

export function createReadOnlyDb(connectionString: string, onError?: (code: string) => void): ReadOnlyDb {
  const pool = new pg.Pool({
    connectionString,
    max: POOL_MAX,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: 10_000, // tolerate a serverless compute waking up
    statement_timeout: STATEMENT_TIMEOUT_MS,
    query_timeout: STATEMENT_TIMEOUT_MS + 2_000,
    application_name: 'quantara-web-readonly',
    allowExitOnIdle: true,
  });
  // An idle client dying (network blip, server restart) must not crash the dev server.
  pool.on('error', (err) => onError?.(categorize(err).code));
  const prepared = new WeakSet<pg.PoolClient>();

  return {
    async read<T>(fn: (q: QueryRunner) => Promise<T>): Promise<T> {
      let client: pg.PoolClient;
      try {
        client = await pool.connect();
      } catch (err) {
        throw categorize(err);
      }
      let broken = false;
      try {
        if (!prepared.has(client)) {
          await client.query('SET default_transaction_read_only = on');
          prepared.add(client);
        }
        await client.query('BEGIN READ ONLY');
        await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
        const runner: QueryRunner = async (name: QueryName, params: readonly QueryParam[] = []) => {
          const text = QUERIES[name];
          if (typeof text !== 'string') throw new DbError('db_error');
          const res = await client.query({ text, values: checkParams(params) });
          return res.rows as Row[];
        };
        const out = await fn(runner);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          broken = true;
        }
        throw categorize(err);
      } finally {
        // a client whose ROLLBACK failed is destroyed rather than returned to the pool
        client.release(broken ? true : undefined);
      }
    },
    async close() {
      await pool.end().catch(() => undefined);
    },
  };
}
