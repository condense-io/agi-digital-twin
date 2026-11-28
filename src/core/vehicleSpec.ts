/**
 * Q1 — illustrative compact EV SUV used by the twin. Parameters are representative of the class,
 * NOT any manufacturer's data. Shared by the simulation (physics) and the renderer (rig hardpoints).
 * Car-local frame: +Z forward, +X left, +Y up; origin on the ground at mid-wheelbase.
 */
export const VEHICLE = {
  id: 'q1-compact-ev-suv',
  name: 'Q1 Compact EV SUV',
  length: 4.0,
  width: 1.8,
  height: 1.6,
  wheelbase: 2.5,
  track: 1.54,
  cgToFront: 1.12,
  cgToRear: 1.38,
  cgHeight: 0.55,
  wheelRadius: 0.34,
  tyreWidth: 0.22,
  rideHeight: 0.2, // underbody clearance
  hover: 0.32, // cyber-zone float height of the car root above the grid
  mass: 1550,
  steeringRatio: 15.5,
  maxSteerWheelDeg: 540,
  gearRatio: 9.0,
  motorTorqueNm: 215,
  motorPowerKw: 105,
  regenPowerKw: 50,
  crr: 0.011,
  cdA: 0.78,
  auxPowerKw: 0.8,
  pack: { series: 96, modules: 8, capacityAh: 120 },
  rightHandDrive: true,
} as const;

const HX = VEHICLE.track / 2;
const AX = VEHICLE.wheelbase / 2;
const R = VEHICLE.wheelRadius;

/** Wheel-centre positions (car-local, at nominal ride). Index order FL, FR, RL, RR. */
export const WHEEL_CENTERS: readonly [number, number, number][] = [
  [HX, R, AX],
  [-HX, R, AX],
  [HX, R, -AX],
  [-HX, R, -AX],
];

/** Driver eye point (RHD → driver on the right = −X). */
export const DRIVER_EYE: [number, number, number] = [-0.37, 1.22, 0.05];

/**
 * Sensor hardware anchors (car-local metres) — used for hotspots and the sensor pods on the car.
 * Keys are the sensor ids used in SensorReading.id.
 */
export const SENSOR_ANCHORS: Record<string, [number, number, number]> = {
  imu: [0, 0.45, 0.15],
  'ws.fl': [HX - 0.12, R, AX],
  'ws.fr': [-HX + 0.12, R, AX],
  'ws.rl': [HX - 0.12, R, -AX],
  'ws.rr': [-HX + 0.12, R, -AX],
  'tpms.fl': [HX + 0.06, R + 0.16, AX + 0.16],
  'tpms.fr': [-HX - 0.06, R + 0.16, AX + 0.16],
  'tpms.rl': [HX + 0.06, R + 0.16, -AX + 0.16],
  'tpms.rr': [-HX - 0.06, R + 0.16, -AX + 0.16],
  sas: [-0.37, 0.75, 0.62],
  brake: [-0.35, 0.7, 1.55],
  motor: [0, 0.45, 1.3],
  inverter: [0.25, 0.62, 1.45],
  gnss: [0, 1.62, -0.95],
  'bms.pack': [0.3, 0.28, 0.9],
  'bms.mod5': [-0.22, 0.27, -0.35],
  'lamp.brake_l': [0.68, 0.95, -1.98],
  'lamp.brake_r': [-0.68, 0.95, -1.98],
  radar: [0, 0.55, 2.0],
  camera: [0, 1.42, 0.55],
  'uss.rear': [0, 0.52, -2.03],
  // ── expanded suite (additive) ──
  // ride-height links: lever from the body to the lower arm, just inboard of each strut
  'rh.fl': [HX - 0.34, R + 0.05, AX - 0.12],
  'rh.fr': [-HX + 0.34, R + 0.05, AX - 0.12],
  'rh.rl': [HX - 0.34, R + 0.05, -AX + 0.12],
  'rh.rr': [-HX + 0.34, R + 0.05, -AX + 0.12],
  // pedal box in the (right-hand-drive) footwell: accelerator outboard, brake-light switch on the brake pedal
  'pedal.acc': [-0.26, 0.4, 0.93],
  'pedal.brk': [-0.45, 0.47, 0.9],
  // thermistors: motor stator (front drive unit) and inverter power stage
  'motor.temp': [-0.12, 0.56, 1.29],
  'inv.temp': [0.33, 0.7, 1.4],
  // battery coolant loop: pump and flow meter ahead of the pack, inlet thermistor on the cooling plate
  'cool.pump': [-0.32, 0.27, 1.06],
  'cool.flow': [-0.08, 0.27, 1.06],
  'cool.tin': [0.31, 0.2, 0.86],
  // BMS cell-voltage extremes and the isolation monitor, on the pack electronics
  'bms.vmin': [0.12, 0.36, 0.78],
  'bms.vmax': [0.12, 0.36, 0.78],
  'hv.iso': [-0.18, 0.36, 0.86],
  // ultrasonic transducers, flush in the bumpers (numbered left → right; +X is left)
  'uss.r1': [0.56, 0.5, -2.0],
  'uss.r2': [0.2, 0.5, -2.0],
  'uss.r3': [-0.2, 0.5, -2.0],
  'uss.r4': [-0.56, 0.5, -2.0],
  'uss.f1': [0.56, 0.5, 2.0],
  'uss.f2': [0.2, 0.5, 2.0],
  'uss.f3': [-0.2, 0.5, 2.0],
  'uss.f4': [-0.56, 0.5, 2.0],
  // stream health rides on the units themselves
  'camera.fc': [0, 1.42, 0.55],
  'radar.tgt': [0, 0.55, 2.0],
  // ambient sensor in the front bumper's lower grille; 12 V battery under the front hood
  'amb.temp': [0.5, 0.3, 2.0],
  'lv.batt': [0.42, 0.66, 1.62],
};
