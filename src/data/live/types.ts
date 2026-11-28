/**
 * Client-side shapes of the live API responses (after runtime validation in ./validate.ts).
 * Times are epoch seconds on the producer / server clock; `now` is the server's clock at response time.
 */
import type { VssValues } from '@/core/live/vss';

export interface NearestStation {
  id: string;
  online: boolean | null;
  distanceKm: number | null;
}

export interface FleetVehicle {
  id: string;
  /** Producer timestamp of the latest sample, epoch s. */
  ts: number;
  sim: boolean;
  /** [lat, lon]; SIM-* cars have no position. */
  position: [number, number] | null;
  nearestStation: NearestStation | null;
  ambientC: number | null;
  gridOutage: boolean | null;
  /** Minimum coolant flow over the producer's 1-h window (negative = historical glitch). */
  coolantFlowMin1h: number | null;
  vss: VssValues;
}

export interface Station {
  id: string;
  lat: number;
  lon: number;
  ports: number | null;
  online: boolean | null;
}

export interface FeedsSnapshot {
  ts: number | null;
  grid: { ts: number | null; load: number | null; outage: boolean | null; stations: Station[] } | null;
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

export interface FleetSnapshot {
  now: number;
  vehicles: FleetVehicle[];
  feeds: FeedsSnapshot | null;
}

export interface WindowStats {
  n: number | null;
  min: number | null;
  max: number | null;
  mean: number | null;
  slopePerS: number | null;
}

/** One vehicle's latest full payload (validated; unknown fields dropped). */
export interface VehicleLatest {
  now: number;
  id: string;
  ts: number;
  vss: VssValues;
  position: [number, number] | null;
  nearestStation: NearestStation | null;
  ambientC: number | null;
  gridOutage: boolean | null;
  edge: { rb: number | null; cap: number | null; ignored: number } | null;
  /** Producer rolling windows, e.g. windows['Coolant.Flow']['1h'].min. */
  windows: Record<string, { '1h'?: WindowStats; '5m'?: WindowStats }>;
}

export interface TelemetryRow {
  ts: number;
  vss: VssValues;
}

export interface TelemetryPage {
  now: number;
  id: string;
  since: number;
  limit: number;
  /** Oldest first. */
  rows: TelemetryRow[];
}

export interface LiveEvent {
  id: string;
  ts: number;
  topic: string;
  kind: string;
  vehicleId: string | null;
  /** Kind-specific payload; unknown kinds are rendered generically. */
  payload: unknown;
}

export interface EventsPage {
  now: number;
  since: number;
  limit: number;
  /** Newest first. */
  events: LiveEvent[];
}
