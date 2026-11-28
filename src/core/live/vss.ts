/**
 * The 24 VSS signals published by the fleet producer (one flat `vss` object per sample).
 * Shared by the server API (allow-list for sanitising payloads) and the client data layer
 * (runtime validation). Pure data: no DOM, no Node.
 */
export const VSS = {
  speed: 'Vehicle.Speed',
  accelLong: 'Vehicle.Acceleration.Longitudinal',
  accelLat: 'Vehicle.Acceleration.Lateral',
  accelVert: 'Vehicle.Acceleration.Vertical',
  lowBeam: 'Vehicle.Body.Lights.Beam.Low.IsOn',
  brake: 'Vehicle.Body.Lights.Brake.IsActive',
  hazard: 'Vehicle.Body.Lights.Hazard.IsSignaling',
  wheelFL: 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed',
  wheelFR: 'Vehicle.Chassis.Axle.Row1.Wheel.Right.Speed',
  wheelRL: 'Vehicle.Chassis.Axle.Row2.Wheel.Left.Speed',
  wheelRR: 'Vehicle.Chassis.Axle.Row2.Wheel.Right.Speed',
  travelFL: 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Suspension.Travel',
  travelFR: 'Vehicle.Chassis.Axle.Row1.Wheel.Right.Suspension.Travel',
  travelRL: 'Vehicle.Chassis.Axle.Row2.Wheel.Left.Suspension.Travel',
  travelRR: 'Vehicle.Chassis.Axle.Row2.Wheel.Right.Suspension.Travel',
  steering: 'Vehicle.Chassis.SteeringWheel.Angle',
  motorPower: 'Vehicle.Powertrain.ElectricMotor.Power',
  motorCurrent: 'Vehicle.Powertrain.ElectricMotor.Current',
  gear: 'Vehicle.Powertrain.Transmission.CurrentGear',
  efficiency: 'Vehicle.Powertrain.TractionBattery.Efficiency',
  coolantFlow: 'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate',
  pumpDuty: 'Vehicle.Powertrain.TractionBattery.Cooling.PumpDuty',
  battTemp: 'Vehicle.Powertrain.TractionBattery.Temperature.Average',
  soc: 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current',
} as const;

export type VssKey = keyof typeof VSS;
export type VssSignal = (typeof VSS)[VssKey];

/** All 24 signal names, in a stable order. */
export const VSS_SIGNALS: readonly VssSignal[] = Object.values(VSS);

const SIGNAL_SET: ReadonlySet<string> = new Set(VSS_SIGNALS);
export const isVssSignal = (k: string): k is VssSignal => SIGNAL_SET.has(k);

/** A sample's signal values (any subset: older history rows carry only 8 of the 24). */
export type VssValues = Partial<Record<VssSignal, number>>;

/**
 * Keep only the known signals with finite numeric values (booleans become 0/1).
 * Anything else in the object is dropped, so unexpected producer fields never travel further.
 */
export function pickVss(raw: unknown): VssValues {
  const out: VssValues = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const name of VSS_SIGNALS) {
    const v = (raw as Record<string, unknown>)[name];
    if (typeof v === 'number' && Number.isFinite(v)) out[name] = v;
    else if (typeof v === 'boolean') out[name] = v ? 1 : 0;
  }
  return out;
}

/** Short-key form used by the compact /api/fleet projection ({ speed: 54, soc: 0.8, … }). */
export type VssCompact = Partial<Record<VssKey, number>>;
const KEYS = Object.keys(VSS) as VssKey[];

export function compactVss(v: VssValues): VssCompact {
  const out: VssCompact = {};
  for (const k of KEYS) {
    const x = v[VSS[k]];
    if (x !== undefined) out[k] = x;
  }
  return out;
}

/** Short-key object → full signal names (finite numbers only; unknown keys dropped). */
export function expandVss(raw: unknown): VssValues {
  const out: VssValues = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const k of KEYS) {
    const x = (raw as Record<string, unknown>)[k];
    if (typeof x === 'number' && Number.isFinite(x)) out[VSS[k]] = x;
  }
  return out;
}

/** Vehicle ids accepted everywhere (fleet cars V000…V099, simulated cars SIM-000…SIM-009). */
export const VEHICLE_ID_RE = /^(V\d{3}|SIM-\d{3})$/;
export const isSimId = (id: string) => id.startsWith('SIM-');
