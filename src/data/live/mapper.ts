/**
 * VSS → twin model mapper: one producer sample (24 VSS signals, producer units) → LiveSample (twin units).
 *
 * Units were verified against the live data (≈ 20k full samples, 110 vehicles, 2026-11-28):
 *  - Vehicle.Speed, wheel speeds: km/h (wheel mean = Vehicle.Speed ± 0.5 km/h).
 *  - Acceleration.Longitudinal: m/s². Values are multiples of 1/3.6 (= 1 km/h per second) and the
 *    brake-lamp samples sit at −0.83 m/s² (3 km/h per s). Correlates with Δspeed/Δt (r = 0.70).
 *  - Acceleration.Lateral: published in g, NOT m/s². It tracks the steering geometry with
 *    aLat · 9.81 = 0.96 · v²·tan(SW/15.5)/2.5 m (spread 0.95…0.97 over ~4k cornering samples), i.e.
 *    v²κ/g with a 2.6 m effective wheelbase. Read as m/s² it would be 10× too small for the steering
 *    the cars report, so it is converted here (× 9.80665).
 *  - Acceleration.Vertical: m/s², gravity removed (median 0.02, p99 2.9 at bumps; ride-comfort range).
 *  - Suspension.Travel: centimetres, + = compression. Left − right travel is −22.6 per g of lateral
 *    acceleration (outer side compressed): as cm that is an 8.4°/g roll gradient over the 1.54 m track,
 *    typical for an SUV; as mm it would be 0.84°/g (stiffer than a race car). Bumps reach 12–16 cm.
 *  - SteeringWheel.Angle: degrees, + = left (sign agrees with lateral acceleration and body roll).
 *  - ElectricMotor.Power kW / Current A (Power/Current = 400 V exactly: nominal pack voltage).
 *  - CurrentGear: VSS code (0 neutral, > 0 forward, < 0 reverse); the fleet reports 3 throughout.
 *  - TractionBattery.Cooling.FlowRate: L/min (assumed; ≈ 12 L/min × PumpDuty), PumpDuty 0..1,
 *    Temperature.Average °C, StateOfCharge.Current fraction 0..1, Efficiency km/kWh.
 * Known producer issues (flagged by the diagnostics, not corrected here): SoC = 0 on the V### fleet
 * while driving; occasional negative coolant-flow readings; and the wheel-speed left/right split has
 * the opposite sign to turning geometry (inner wheels read faster; well inside the ±2 km/h tolerance).
 */
import type { DriveMode, Gear } from '@/core/contracts';
import type { LiveSample } from '@/core/live/sample';
import { implausibleSignals } from '@/core/live/diagnostics';
import { VSS, pickVss, type VssValues } from '@/core/live/vss';

export const G = 9.80665;
/** Producer lateral acceleration (g) → m/s². */
export const LAT_ACCEL_TO_MPS2 = G;
/** Producer suspension travel (cm) → m. */
export const TRAVEL_TO_M = 0.01;

const val = (vss: VssValues, k: keyof typeof VSS): number | null => {
  const v = vss[VSS[k]];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const scaled = (v: number | null, k: number) => (v === null ? null : v * k);
const flag = (v: number | null) => (v === null ? null : v >= 0.5);

/** Map one producer sample to twin units. `vss` may be raw JSON (it is sanitised to the 24 signals). */
export function vssToSample(vss: VssValues | Record<string, unknown>, ts: number): LiveSample {
  const v = pickVss(vss);
  const sample: LiveSample = {
    t: ts,
    speedKmh: val(v, 'speed'),
    accelLong: val(v, 'accelLong'),
    accelLat: scaled(val(v, 'accelLat'), LAT_ACCEL_TO_MPS2),
    accelVert: val(v, 'accelVert'),
    wheelKmh: [val(v, 'wheelFL'), val(v, 'wheelFR'), val(v, 'wheelRL'), val(v, 'wheelRR')],
    travelM: [
      scaled(val(v, 'travelFL'), TRAVEL_TO_M),
      scaled(val(v, 'travelFR'), TRAVEL_TO_M),
      scaled(val(v, 'travelRL'), TRAVEL_TO_M),
      scaled(val(v, 'travelRR'), TRAVEL_TO_M),
    ],
    steeringDeg: val(v, 'steering'),
    lowBeam: flag(val(v, 'lowBeam')),
    brake: flag(val(v, 'brake')),
    hazard: flag(val(v, 'hazard')),
    gear: val(v, 'gear'),
    powerKw: val(v, 'motorPower'),
    currentA: val(v, 'motorCurrent'),
    efficiencyKmPerKwh: val(v, 'efficiency'),
    coolantFlowLpm: val(v, 'coolantFlow'),
    pumpDuty: val(v, 'pumpDuty'),
    battTempC: val(v, 'battTemp'),
    soc: val(v, 'soc'),
  };
  // physical limits: flag impossible values (they stay as reported; diagnostics explain them)
  const bad = implausibleSignals(sample);
  if (bad.length) sample.implausible = bad;
  return sample;
}

/** VSS CurrentGear → the twin's P/R/N/D. 126/127 are the VSS park/drive codes. */
export function gearToTwin(raw: number | null, speedKmh: number | null): Gear {
  if (raw === null) return Math.abs(speedKmh ?? 0) > 0.5 ? 'D' : 'P';
  if (raw === 126) return 'P';
  if (raw === 127 || raw > 0) return 'D';
  if (raw < 0) return 'R';
  return 'N';
}

/** Drive mode from speed and gear (the twin's camera director keys off it). */
export function driveModeOf(gear: Gear, speedKmh: number): DriveMode {
  if (gear === 'R' || speedKmh < -0.5) return Math.abs(speedKmh) > 0.5 ? 'REVERSING' : 'STOPPED';
  if (Math.abs(speedKmh) > 0.5) return 'DRIVING';
  return gear === 'P' ? 'PARKED' : 'STOPPED';
}
