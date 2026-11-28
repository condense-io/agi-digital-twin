/** Live data layer: typed + validated fetchers, polling hooks, the VSS → twin mapper and history. */
export * from './types';
export { LiveApiError, describeLiveError, fetchEvents, fetchFleet, fetchTelemetry, fetchVehicle } from './api';
export { LiveValidationError, parseEvents, parseFleet, parseTelemetry, parseVehicle } from './validate';
export { Poller, STALE_AFTER_S, type PollState, type PollStatus, type PollerOptions, type VisibilitySource } from './poll';
export { EVENTS_POLL_MS, FLEET_POLL_MS, VEHICLE_POLL_MS, fleetDataTime, useEvents, useFleet, useTelemetry, useVehicle, type LiveResource } from './hooks';
export { G, LAT_ACCEL_TO_MPS2, TRAVEL_TO_M, driveModeOf, gearToTwin, vssToSample } from './mapper';
export { SampleHistory, fleetDiagnostics, type VehicleHealth } from './history';
