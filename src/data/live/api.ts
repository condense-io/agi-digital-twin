/**
 * Typed fetchers for the live API (same-origin /api/*, served by the dev / preview server plugin).
 * Every response is validated at runtime before it reaches the app.
 */
import { VEHICLE_ID_RE } from '@/core/live/vss';
import type { EventsPage, FleetSnapshot, TelemetryPage, VehicleLatest } from './types';
import { parseEvents, parseFleet, parseTelemetry, parseVehicle } from './validate';

export const LIVE_API_BASE = '/api';

export class LiveApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`live api ${status} ${code}`);
    this.name = 'LiveApiError';
  }
}

async function getJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(`${LIVE_API_BASE}${path}`, {
    method: 'GET',
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    let code = `http_${res.status}`;
    try {
      const body: unknown = await res.json();
      if (typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string') code = (body as { error: string }).error;
    } catch {
      // non-JSON error body: keep the status code
    }
    throw new LiveApiError(res.status, code);
  }
  return res.json();
}

function checkId(id: string): string {
  if (!VEHICLE_ID_RE.test(id)) throw new LiveApiError(400, 'invalid_id');
  return encodeURIComponent(id);
}

const qs = (params: Record<string, number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && Number.isFinite(v)) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export async function fetchFleet(signal?: AbortSignal): Promise<FleetSnapshot> {
  return parseFleet(await getJson('/fleet', signal));
}

export async function fetchVehicle(id: string, signal?: AbortSignal): Promise<VehicleLatest> {
  return parseVehicle(await getJson(`/vehicles/${checkId(id)}`, signal));
}

export async function fetchTelemetry(id: string, opts: { since?: number; limit?: number } = {}, signal?: AbortSignal): Promise<TelemetryPage> {
  const q = qs({ since: opts.since === undefined ? undefined : Math.floor(opts.since), limit: opts.limit });
  return parseTelemetry(await getJson(`/vehicles/${checkId(id)}/telemetry${q}`, signal));
}

export async function fetchEvents(opts: { since?: number; limit?: number } = {}, signal?: AbortSignal): Promise<EventsPage> {
  const q = qs({ since: opts.since === undefined ? undefined : Math.floor(opts.since), limit: opts.limit });
  return parseEvents(await getJson(`/events${q}`, signal));
}

/** A short, user-facing description of a fetch failure (never raw error text). */
export function describeLiveError(err: unknown): string {
  if (err instanceof LiveApiError) {
    if (err.status === 503) return 'Live data source unavailable';
    if (err.status === 429) return 'Rate limited; backing off';
    if (err.status === 404) return 'Not found';
    if (err.status === 400) return 'Invalid request';
    return `Server error (${err.status})`;
  }
  if (err instanceof Error && err.name === 'LiveValidationError') return 'Unexpected data from the server';
  return 'Network error';
}
