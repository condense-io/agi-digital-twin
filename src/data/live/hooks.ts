/**
 * React bindings for the live data layer: fleet every 5 s, one vehicle every 2 s, history on demand.
 * Each hook owns one Poller per mount (StrictMode-safe: start/stop are idempotent and restartable).
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { VEHICLE_ID_RE } from '@/core/live/vss';
import { describeLiveError, fetchEvents, fetchFleet, fetchTelemetry, fetchVehicle } from './api';
import { Poller, type PollState } from './poll';
import type { EventsPage, FleetSnapshot, TelemetryPage, VehicleLatest } from './types';

export const FLEET_POLL_MS = 5000;
export const VEHICLE_POLL_MS = 2000;
export const EVENTS_POLL_MS = 15_000;

export interface LiveResource<T> extends PollState<T> {
  refresh: () => void;
  /** Server-clock now, epoch s (for ages and staleness). */
  serverNow: () => number;
}

const IDLE: PollState<never> = { data: null, status: 'idle', error: null, failures: 0, lastSuccessAt: null, clockOffsetS: 0, nextDelayMs: null };
const noop = () => undefined;
const subscribeNone = () => noop;
const getIdle = () => IDLE;

function usePoller<T>(poller: Poller<T> | null): LiveResource<T> {
  useEffect(() => {
    if (!poller) return;
    poller.start();
    return () => poller.stop();
  }, [poller]);
  const state = useSyncExternalStore<PollState<T>>(poller ? poller.subscribe : subscribeNone, poller ? poller.getState : getIdle);
  return useMemo(
    () => ({ ...state, refresh: poller ? poller.refresh : noop, serverNow: () => (poller ? poller.serverNow() : Date.now() / 1000) }),
    [state, poller],
  );
}

/** Newest producer timestamp in a fleet snapshot (the fleet is live while any car is). */
export function fleetDataTime(d: FleetSnapshot): number | null {
  let max = -Infinity;
  for (const v of d.vehicles) if (v.ts > max) max = v.ts;
  return Number.isFinite(max) ? max : (d.feeds?.ts ?? null);
}

export function useFleet(): LiveResource<FleetSnapshot> {
  const poller = useMemo(
    () =>
      new Poller<FleetSnapshot>({
        fetcher: (signal) => fetchFleet(signal),
        intervalMs: FLEET_POLL_MS,
        dataTime: fleetDataTime,
        serverTime: (d) => d.now,
        describeError: describeLiveError,
      }),
    [],
  );
  return usePoller(poller);
}

export function useVehicle(id: string | null): LiveResource<VehicleLatest> {
  const poller = useMemo(
    () =>
      id && VEHICLE_ID_RE.test(id)
        ? new Poller<VehicleLatest>({
            fetcher: (signal) => fetchVehicle(id, signal),
            intervalMs: VEHICLE_POLL_MS,
            dataTime: (d) => d.ts,
            serverTime: (d) => d.now,
            describeError: describeLiveError,
          })
        : null,
    [id],
  );
  return usePoller(poller);
}

/** History on demand: fetched once per (id, window); refresh() re-fetches. */
export function useTelemetry(id: string | null, lookbackS = 3600, limit = 600): LiveResource<TelemetryPage> {
  const poller = useMemo(
    () =>
      id && VEHICLE_ID_RE.test(id)
        ? new Poller<TelemetryPage>({
            fetcher: (signal) => fetchTelemetry(id, { since: Date.now() / 1000 - lookbackS, limit }, signal),
            intervalMs: 0,
            serverTime: (d) => d.now,
            describeError: describeLiveError,
          })
        : null,
    [id, lookbackS, limit],
  );
  return usePoller(poller);
}

/** The newest fleet events (all topics / kinds), refreshed every 15 s. */
export function useEvents(limit = 20): LiveResource<EventsPage> {
  const poller = useMemo(
    () =>
      new Poller<EventsPage>({
        fetcher: (signal) => fetchEvents({ limit }, signal),
        intervalMs: EVENTS_POLL_MS,
        serverTime: (d) => d.now,
        describeError: describeLiveError,
      }),
    [limit],
  );
  return usePoller(poller);
}
