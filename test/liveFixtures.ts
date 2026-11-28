/**
 * Hand-written fixtures shaped like the live producer's payloads (schema inspected 2026-11-28).
 * Values are illustrative, not production data. Producer units: lateral acceleration in g, suspension
 * travel in cm (see src/data/live/mapper.ts).
 */
import type { LiveSample } from '@/core/live/sample';
import { vssToSample } from '@/data/live/mapper';

export type VssFixture = Record<string, number>;

/** Lateral acceleration (g) a car with the fleet's geometry produces at this speed and steering. */
export function latG(speedKmh: number, steeringDeg: number): number {
  const v = speedKmh / 3.6;
  const delta = ((steeringDeg / 15.5) * Math.PI) / 180;
  return (v * v * Math.tan(delta)) / 2.6 / 9.80665;
}

/** A plausible cruising fleet sample (54 km/h, gentle steering, 70 % pump duty). */
export function vss(over: VssFixture = {}): VssFixture {
  const speed = over['Vehicle.Speed'] ?? 54;
  const sw = over['Vehicle.Chassis.SteeringWheel.Angle'] ?? 1.5;
  const lat = latG(speed, sw);
  // body roll: left − right travel ≈ −22.6 cm per g, split across the two sides
  const roll = -22.6 * lat;
  return {
    'Vehicle.Speed': speed,
    'Vehicle.Acceleration.Longitudinal': 0,
    'Vehicle.Acceleration.Lateral': Number(lat.toFixed(4)),
    'Vehicle.Acceleration.Vertical': 0.03,
    'Vehicle.Body.Lights.Beam.Low.IsOn': 1,
    'Vehicle.Body.Lights.Brake.IsActive': 0,
    'Vehicle.Body.Lights.Hazard.IsSignaling': 0,
    'Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed': speed + 0.2,
    'Vehicle.Chassis.Axle.Row1.Wheel.Right.Speed': speed - 0.1,
    'Vehicle.Chassis.Axle.Row2.Wheel.Left.Speed': speed + 0.1,
    'Vehicle.Chassis.Axle.Row2.Wheel.Right.Speed': speed - 0.2,
    'Vehicle.Chassis.Axle.Row1.Wheel.Left.Suspension.Travel': 0.4 + roll / 2,
    'Vehicle.Chassis.Axle.Row1.Wheel.Right.Suspension.Travel': 0.4 - roll / 2,
    'Vehicle.Chassis.Axle.Row2.Wheel.Left.Suspension.Travel': 0.3 + roll / 2,
    'Vehicle.Chassis.Axle.Row2.Wheel.Right.Suspension.Travel': 0.3 - roll / 2,
    'Vehicle.Chassis.SteeringWheel.Angle': sw,
    'Vehicle.Powertrain.ElectricMotor.Power': 0.8 * speed,
    'Vehicle.Powertrain.ElectricMotor.Current': (0.8 * speed * 1000) / 400,
    'Vehicle.Powertrain.Transmission.CurrentGear': 3,
    'Vehicle.Powertrain.TractionBattery.Efficiency': 6.0,
    'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate': 8.4,
    'Vehicle.Powertrain.TractionBattery.Cooling.PumpDuty': 0.7,
    'Vehicle.Powertrain.TractionBattery.Temperature.Average': 29.6,
    'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 0.8,
    ...over,
  };
}

/** The 8-signal subset carried by older history rows. */
export function vssLegacy(over: VssFixture = {}): VssFixture {
  const full = vss(over);
  const keep = [
    'Vehicle.Speed',
    'Vehicle.Powertrain.ElectricMotor.Power',
    'Vehicle.Powertrain.ElectricMotor.Current',
    'Vehicle.Powertrain.TractionBattery.Efficiency',
    'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate',
    'Vehicle.Powertrain.TractionBattery.Cooling.PumpDuty',
    'Vehicle.Powertrain.TractionBattery.Temperature.Average',
    'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current',
  ];
  return Object.fromEntries(keep.map((k) => [k, full[k]!]));
}

const win = (v: number) => ({ n: 86, max: v, min: v, mean: v, slope_per_s: 0 });

/** latest.payload of a fleet car (vss:V###). */
export function fleetPayload(id: string, ts: number, signals: VssFixture = vss()) {
  return {
    ts,
    kind: 'vss',
    vehicle_id: id,
    vss: signals,
    position: [12.9312, 77.5641],
    nearest_station: { id: 'ST4', online: true, distance_km: 2.4 },
    ambient_c: 26.5,
    grid_outage: false,
    edge: { rb: 1, cap: 1, ignored: [] },
    windows: {
      'Power.kW': { '1h': win(43.2), '5m': win(43.2) },
      'Battery.Temp': { '1h': win(29.6), '5m': win(29.6) },
      'Coolant.Flow': { '1h': { n: 700, max: 8.5, min: -0.12, mean: 8.4, slope_per_s: 0 }, '5m': win(8.4) },
      'Battery.kmPerKwh': { '1h': win(6), '5m': win(6) },
    },
  };
}

/** latest.payload of a simulated car (vss:SIM-###): no position, windows or station. */
export function simPayload(id: string, ts: number, signals: VssFixture = vss()) {
  return { ts, kind: 'vss', vehicle_id: id, vss: signals };
}

/** latest.payload of the 'feeds' key. */
export function feedsPayload(ts: number) {
  return {
    ts,
    kind: 'feeds',
    grid: {
      ts,
      load: 0.53,
      outage: false,
      stations: [
        { id: 'ST0', lat: 12.9, lon: 77.52, ports: 6, online: true },
        { id: 'ST1', lat: 12.92, lon: 77.52, ports: 6, online: false },
      ],
    },
    weather: { source: 'open-meteo', wind_kmh: 4.9, ambient_c: 26.7 },
    edge_counters: { escalated: 0, bytes_sent: 1000, bytes_saved: 3000, edge_resolved: 0, bytes_baseline: 4000, resolved_ratio: null },
  };
}

/** A run of samples every `dt` seconds from `t0`, each built from `fn(i)`. */
export function series(t0: number, n: number, dt: number, fn: (i: number) => VssFixture = () => vss()): LiveSample[] {
  return Array.from({ length: n }, (_, i) => vssToSample(fn(i), t0 + i * dt));
}
