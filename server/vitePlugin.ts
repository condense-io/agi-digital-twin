/**
 * Mounts the live-data API (/api/*) on the Vite dev server AND the preview server, so `pnpm dev` and
 * `pnpm preview` both serve live data locally. Nothing here runs during `vite build`, and nothing here
 * is ever part of the client bundle.
 *
 * DATABASE_URL comes from .env.local via loadEnv(mode, cwd, '') at config time and stays in this
 * closure (server-side only; never VITE_-prefixed, never logged). The pg driver and the pool are
 * loaded lazily on the first /api request.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import { createApiHandler, SECURITY_HEADERS, type ApiRequest, type ApiResponse } from './api';

type Handler = (req: ApiRequest) => Promise<ApiResponse>;

export function liveApiPlugin(): Plugin {
  let databaseUrl: string | undefined;
  let handler: Promise<Handler> | null = null;
  let closeDb: (() => Promise<void>) | null = null;
  let warn: (msg: string) => void = () => undefined;
  const lastWarn = new Map<string, number>();

  const onError = (code: string) => {
    const now = Date.now();
    if (now - (lastWarn.get(code) ?? 0) < 10_000) return; // at most one line per code per 10 s
    lastWarn.set(code, now);
    warn(`[live-api] request failed: ${code}`);
  };

  const getHandler = (): Promise<Handler> => {
    handler ??= (async () => {
      if (!databaseUrl) return createApiHandler({ db: null, onError });
      const { createReadOnlyDb } = await import('./db');
      const db = createReadOnlyDb(databaseUrl, onError);
      closeDb = () => db.close();
      return createApiHandler({ db, onError });
    })();
    return handler;
  };

  const middleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => {
    const raw = req.url ?? '';
    if (!(raw === '/api' || raw.startsWith('/api/') || raw.startsWith('/api?'))) return next();
    const send = (r: ApiResponse) => {
      res.statusCode = r.status;
      for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
      res.end(r.body);
    };
    let url: URL;
    try {
      url = new URL(raw, 'http://localhost');
    } catch {
      send({ status: 400, headers: { ...SECURITY_HEADERS }, body: JSON.stringify({ error: 'bad_request', message: 'The request is invalid.' }) });
      return;
    }
    const query = Object.create(null) as Record<string, string>;
    for (const [k, v] of url.searchParams) if (!Object.hasOwn(query, k)) query[k] = v;
    // Behind fly.io every request arrives from the proxy, so rate-limit on the client address its edge sets (only trusted when running on fly).
    const flyIp = process.env.FLY_APP_NAME ? req.headers['fly-client-ip'] : undefined;
    const ip = (typeof flyIp === 'string' && flyIp) || req.socket.remoteAddress || 'unknown';
    const apiReq: ApiRequest = { method: req.method ?? 'GET', path: url.pathname, query, ip };
    getHandler()
      .then((h) => h(apiReq))
      .then(send)
      .catch(() => send({ status: 500, headers: { ...SECURITY_HEADERS }, body: JSON.stringify({ error: 'internal', message: 'Internal error.' }) }));
  };

  const mount = (server: ViteDevServer | PreviewServer) => {
    warn = (msg) => server.config.logger.warn(msg);
    server.middlewares.use(middleware);
    server.httpServer?.once('close', () => {
      void closeDb?.();
      closeDb = null;
      handler = null;
    });
  };

  return {
    name: 'quantara:live-api',
    configResolved(config) {
      const url = loadEnv(config.mode, process.cwd(), '').DATABASE_URL;
      databaseUrl = url && url.trim() ? url.trim() : undefined;
    },
    configureServer(server) {
      mount(server);
    },
    configurePreviewServer(server) {
      mount(server);
    },
  };
}
