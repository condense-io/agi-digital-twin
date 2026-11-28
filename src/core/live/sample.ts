/**
 * One live telemetry sample in twin units (the output of the VSS mapper in src/data/live/mapper.ts).
 * Conventions follow the twin contract / ISO 8855: + = forward, + = LEFT, + = up.
 * `null` = the signal was absent from this sample (older history rows carry 8 of the 24 signals).
 */
export type Quad4 = [number | null, number | null, number | null, number | null]; // FL, FR, RL, RR

export interface LiveSample {
  /** Producer timestamp, epoch seconds. */
  t: number;
  speedKmh: number | null;
  /** m/s², + = speeding up. */
  accelLong: number | null;
  /** m/s², + = towards the left (centripetal acceleration in a left turn). */
  accelLat: number | null;
  /** m/s², gravity removed, + = up. */
  accelVert: number | null;
  /** Wheel speeds, km/h. */
  wheelKmh: Quad4;
  /** Suspension travel, metres, + = compression (bump). */
  travelM: Quad4;
  /** Steering-wheel angle, degrees, + = left. */
  steeringDeg: number | null;
  lowBeam: boolean | null;
  brake: boolean | null;
  hazard: boolean | null;
  /** VSS CurrentGear as published: 0 neutral, > 0 forward, < 0 reverse (126 park / 127 drive tolerated). */
  gear: number | null;
  /** Traction power, kW (+ = drawing from the pack). */
  powerKw: number | null;
  /** Motor current, A (+ = motoring). */
  currentA: number | null;
  efficiencyKmPerKwh: number | null;
  /** Battery coolant flow, L/min (unit assumed; the producer does not publish it). */
  coolantFlowLpm: number | null;
  /** Coolant pump duty, 0..1. */
  pumpDuty: number | null;
  /** Pack average temperature, °C. */
  battTempC: number | null;
  /** BMS state of charge as a fraction 0..1. */
  soc: number | null;
  /** Signals outside their physical limits (absent when every value is plausible). Values stay as reported. */
  implausible?: ImplausibleSignal[];
}

/** A signal of this sample that is outside its physical limits (see LIVE_LIMITS in diagnostics.ts). */
export interface ImplausibleSignal {
  /** LiveSample field, e.g. 'coolantFlowLpm', 'soc', 'wheelKmh[2]'. */
  signal: string;
  /** The value as reported (display units: SoC in %). */
  raw: number;
  quality: 'implausible';
  reason: string;
}

export const EMPTY_QUAD: Quad4 = [null, null, null, null];
