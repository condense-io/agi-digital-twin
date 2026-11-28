/**
 * Landing copy and illustrative data (UI spec §6.7: calm, precise, engineering-grade; British English).
 * Everything here is synthetic and brandless. Sensor anchors refer to SENSOR_ANCHORS keys in
 * src/core/vehicleSpec.ts.
 */

const UNIT = /(\d) (?=(?:ms|s|Hz|km\/h|g|A|V|bar|kbit\/s|kPa|°C|fps|m|L\/min|%)(?!\p{L}))/gu;
/** Prose: a narrow no-break space (U+202F) between a number and its unit, so the two never part (§6.3). */
const u = (s: string): string => s.replace(UNIT, '$1 ');
/** Data (mono) slots: every space becomes a no-break space (U+00A0), e.g. "50 Hz", "≈ 2 s". */
export const nb = (s: string): string => s.replace(/ /g, ' ');

export interface SensorItem {
  id: string;
  /** Card title (at most 44 characters). */
  name: string;
  /** Short name for the stage callout and the index. */
  short: string;
  what: string;
  signal: string;
  /** A custom signal added to the COVESA VSS catalogue. */
  overlay?: boolean;
  rate: string;
  /** SENSOR_ANCHORS keys; the first one carries the callout. */
  anchors: string[];
}

/**
 * The sensor families on the Q1, in the order the sensors section calls them out. Every family is simulated
 * (measured value, twin estimate, residual, rule, health); none is decoration. Rates are the simulation's
 * own sample rates; `overlay` marks a signal name outside the standard catalogue.
 */
const SENSOR_COPY: readonly SensorItem[] = [
  {
    id: 'imu',
    name: 'Inertial measurement unit (IMU)',
    short: 'IMU',
    what: 'Three-axis acceleration and angular rate at the centre of mass. In a firm stop, it is checked against the brake force balance.',
    signal: 'Vehicle.Acceleration.Longitudinal',
    rate: '100 Hz',
    anchors: ['imu'],
  },
  {
    id: 'ws',
    name: 'Wheel speed (4 sensors)',
    short: 'Wheel speed',
    what: 'Tone-ring sensors at each hub. Readings are signed, so reversing reads negative.',
    signal: 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed',
    rate: '50 Hz',
    anchors: ['ws.fl', 'ws.fr', 'ws.rl', 'ws.rr'],
  },
  {
    id: 'tpms',
    name: 'Tyre pressure (4 sensors)',
    short: 'Tyre pressure',
    what: 'Tyre-pressure monitoring (TPMS) at each wheel, cross-checked against temperature and rolling radius.',
    signal: 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Tire.Pressure',
    rate: '1 Hz',
    anchors: ['tpms.fl', 'tpms.fr', 'tpms.rl', 'tpms.rr'],
  },
  {
    id: 'sas',
    name: 'Steering angle',
    short: 'Steering angle',
    what: 'Column-mounted angle sensor. Positive angles steer left.',
    signal: 'Vehicle.Chassis.SteeringWheel.Angle',
    rate: '50 Hz',
    anchors: ['sas'],
  },
  {
    id: 'brake',
    name: 'Brake pressure',
    short: 'Brake pressure',
    what: 'Hydraulic circuit pressure at the stability-control unit.',
    signal: 'Vehicle.Chassis.Brake.CircuitPressure',
    overlay: true,
    rate: '50 Hz',
    anchors: ['brake'],
  },
  {
    id: 'gnss',
    name: 'GNSS receiver',
    short: 'GNSS',
    what: 'Satellite positioning (GNSS): position, heading and ground speed from the roof antenna.',
    signal: 'Vehicle.CurrentLocation.Latitude',
    rate: '10 Hz',
    anchors: ['gnss'],
  },
  {
    id: 'radar',
    name: 'Front radar',
    short: 'Front radar',
    what: 'Range and range rate to objects ahead of the vehicle. The target count is checked against mapped landmarks, which exposes a frozen radar.',
    signal: 'Vehicle.ADAS.Radar.Front.ObjectCount',
    overlay: true,
    rate: '20 Hz',
    anchors: ['radar'],
  },
  {
    id: 'camera',
    name: 'Forward camera',
    short: 'Forward camera',
    what: 'Lane-offset and object detections from behind the windscreen. A frame counter exposes a frozen image.',
    signal: 'Vehicle.ADAS.Camera.Front.FrameCounter',
    overlay: true,
    rate: '30 fps',
    anchors: ['camera'],
  },
  {
    id: 'uss',
    name: 'Parking distance (8 sensors)',
    short: 'Parking distance',
    what: 'Ultrasonic ranging in both bumpers for parking manoeuvres. Each reading is checked against its neighbours and the vehicle’s own motion.',
    signal: 'Vehicle.ADAS.ObstacleDetection.Rear.Distance',
    overlay: true,
    rate: '10 Hz',
    anchors: ['uss.r2', 'uss.r1', 'uss.r3', 'uss.r4'],
  },
  {
    id: 'bms',
    name: 'Battery management system (BMS)',
    short: 'Battery management',
    what: 'Monitors 96 cell voltages (reporting the lowest and highest), 8 module temperatures and pack current.',
    signal: 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current',
    rate: '10 Hz',
    anchors: ['bms.pack', 'bms.mod5', 'bms.vmin'],
  },
  {
    id: 'rh',
    name: 'Ride height (4 sensors)',
    short: 'Ride height',
    what: 'Suspension travel at each corner, checked against a seven-degree-of-freedom ride model, the other corners and the IMU.',
    signal: 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Suspension.Travel',
    overlay: true,
    rate: '50 Hz',
    anchors: ['rh.fl', 'rh.fr', 'rh.rl', 'rh.rr'],
  },
  {
    id: 'pedal',
    name: 'Pedal sensors',
    short: 'Pedal sensors',
    what: 'Accelerator position is checked against motor torque, and the brake switch against line pressure.',
    signal: 'Vehicle.Chassis.Accelerator.PedalPosition',
    rate: '50 Hz',
    anchors: ['pedal.acc', 'pedal.brk'],
  },
  {
    id: 'drive',
    name: 'Drive-unit temperatures',
    short: 'Motor and inverter',
    what: 'Motor stator and inverter thermistors, checked against lumped thermal models driven by torque and power.',
    signal: 'Vehicle.Powertrain.ElectricMotor.Temperature',
    rate: '10 Hz',
    anchors: ['motor.temp', 'inv.temp'],
  },
  {
    id: 'coolant',
    name: 'Battery coolant loop',
    short: 'Coolant loop',
    what: 'Pump duty, flow rate and inlet temperature. Flow is checked against the pump curve at the commanded duty.',
    signal: 'Vehicle.Powertrain.TractionBattery.Coolant.FlowRate',
    overlay: true,
    rate: '10 Hz',
    anchors: ['cool.flow', 'cool.pump', 'cool.tin'],
  },
  {
    id: 'iso',
    name: 'Isolation monitor',
    short: 'Isolation monitor',
    what: 'High-voltage (HV) isolation resistance, which varies slowly with pack temperature.',
    signal: 'Vehicle.Powertrain.TractionBattery.IsolationResistance',
    overlay: true,
    rate: '1 Hz',
    anchors: ['hv.iso'],
  },
  {
    id: 'amb',
    name: 'Ambient temperature',
    short: 'Ambient temperature',
    what: 'Bumper-mounted air-temperature sensor, checked against the weather and its own heat soak at standstill.',
    signal: 'Vehicle.Exterior.AirTemperature',
    rate: '1 Hz',
    anchors: ['amb.temp'],
  },
  {
    id: 'lv',
    name: 'Low-voltage system (12 V)',
    short: '12 V system',
    what: 'Low-voltage battery, held up by the DC-DC converter while the high-voltage system is active.',
    signal: 'Vehicle.LowVoltageBattery.CurrentVoltage',
    rate: '10 Hz',
    anchors: ['lv.batt'],
  },
];
export const SENSORS: readonly SensorItem[] = SENSOR_COPY.map((s) => ({ ...s, name: u(s.name), what: u(s.what) }));

/** Number of exposed channels the sensors copy cites (a test keeps it equal to the simulation's). */
export const CHANNEL_COUNT = 45;

export type StateGlyph = 'ALARM' | 'PENDING' | 'STALE' | 'VIRTUAL';

export interface FailureItem {
  id: string;
  title: string;
  body: string;
  /** The fault as injected. */
  injection: string;
  /** How it is detected; `formula` (optional) is the check written out (`_x` = subscript), shown in a tooltip. */
  detection: string;
  formula?: string;
  /** Time to detect. */
  ttd: string;
  /** Warning lamp(s) and their colour. */
  lamp: string;
  state: StateGlyph;
  stateLabel: string;
  /** The channel, as the stage callout names it. */
  channel: string;
  anchor: string;
}

const FAILURE_COPY: readonly FailureItem[] = [
  {
    id: 'ws-dropout',
    title: 'Wheel-speed dropout at a speed breaker',
    body: 'The front-left wheel-speed sensor reads zero while crossing a speed breaker. The measured wheel stops, the estimated wheel keeps turning and a virtual sensor replaces the channel.',
    injection: 'Front-left wheel speed forced to 0 at speed breaker 2',
    detection: 'Deviation from the median of the other wheels, motor speed and GNSS',
    ttd: '0.3 s',
    lamp: 'ABS, amber',
    state: 'VIRTUAL',
    stateLabel: 'Virtual value in use',
    channel: 'Wheel speed FL',
    anchor: 'ws.fl',
  },
  {
    id: 'imu-stuck',
    title: 'IMU frozen during hard braking',
    body: 'All six IMU channels freeze during a 0.6 g stop. The measured body holds the frozen readings; the estimate pitches forward as the brake pressure predicts.',
    injection: 'All IMU channels held once brake pressure exceeds 30 bar',
    detection: 'Measured acceleration vs. the rate of change of reference speed, plus a constant-value check',
    formula: 'a_x vs. v̇_ref − g·sin θ',
    ttd: '0.25 s',
    lamp: 'ESC, amber',
    state: 'ALARM',
    stateLabel: 'Alarm: IMU frozen',
    channel: 'IMU',
    anchor: 'imu',
  },
  {
    id: 'sas-bias',
    title: 'Steering-angle offset',
    body: 'A +6° calibration offset at the steering wheel (0.39° at the road wheels). Yaw rate from the gyro and from the rear wheels agree with each other but not with steering, so the steering sensor is isolated.',
    injection: 'Steering-angle offset of +6°',
    detection: 'Two-out-of-three yaw-rate vote: gyro, rear wheel speeds, steering angle',
    ttd: '≈ 2 s',
    lamp: 'STR and ESC, amber',
    state: 'ALARM',
    stateLabel: 'Steering angle isolated',
    channel: 'Steering angle',
    anchor: 'sas',
  },
  {
    id: 'thermal',
    title: 'Thermal precursor in battery module 5',
    body: 'A 20 A internal short in one cell. Voltage and temperature residuals agree within 120 s, indicating a process fault rather than a sensor fault. The twin recommends a controlled stop.',
    injection: 'Cell 55, 20 A internal short',
    detection: 'Cell-voltage and thermal residuals in the same module',
    ttd: '≈ 55 s',
    lamp: 'Battery temperature and HV, red',
    state: 'ALARM',
    stateLabel: 'Process fault: module 5',
    channel: 'Battery module 5',
    anchor: 'bms.mod5',
  },
  {
    id: 'link',
    title: 'Telemetry link degradation',
    body: 'Cellular bandwidth falls to 10 kbit/s, then the link drops for 30 s. The measured car holds its last state and is greyed out; the twin keeps predicting and re-synchronises when buffered data arrives.',
    injection: '60 → 10 kbit/s, 20 % packet loss, 30 s outage',
    detection: 'Per-group data age, sequence gaps and MQTT Last Will',
    ttd: '0–10 s',
    lamp: 'Affected lamps show “not available”',
    state: 'STALE',
    stateLabel: 'Stale: telemetry',
    channel: 'Telemetry link',
    anchor: 'gnss',
  },
];
export const FAILURES: readonly FailureItem[] = FAILURE_COPY.map((f) => ({ ...f, body: u(f.body), injection: u(f.injection) }));

export const TWIN_BEATS = [
  {
    word: 'Physical',
    body: 'Sensor values as reported, without fusion or filtering. Each moving part of the solid car follows exactly one sensor channel.',
  },
  {
    word: 'Model',
    body: 'The vehicle model’s prediction from driver inputs alone: accelerator, brake and steering. Run open-loop, it drifts over time, so it is never used on its own.',
  },
  {
    word: 'Twin',
    body: 'The model, calibrated online and corrected by every sensor that passes validation. The cyan outline shows this estimate; the residual between measurement and estimate drives fault detection.',
  },
] as const;

export const MOTION_BEATS = [
  {
    word: 'Braking',
    signal: 'Vehicle.Body.Lights.Brake.IsActive',
    value: 'ACTIVE',
    note: u('A 0.6 g stop. The body pitches forward on its springs and settles at standstill. Brake lamps follow the pedal switch and regenerative deceleration.'),
    /** The stage draws this beat's body motion with a visual gain (choreo.ts MOTION_GAIN): say so. */
    gain: 'Pitch drawn at 3× scale',
  },
  {
    word: 'Reversing',
    signal: 'Vehicle.Powertrain.Transmission.SelectedGear',
    value: '−1 (R)',
    note: 'Reverse lamps on; all four wheel speeds read negative. The direction bit can also be faulted.',
  },
  {
    word: 'Speed breaker',
    signal: 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Suspension.Travel',
    value: 'front axle, then rear axle',
    note: 'The rear axle reaches the breaker one wheelbase later. The twin predicts the delay as wheelbase ÷ speed (L/v).',
  },
] as const;

/** Wheel speed is sampled at 50 Hz in the simulation (core/sensors.ts), the IMU at 100 Hz. */
export const PIPELINE = [
  { id: 'vehicle', title: 'Vehicle', detail: 'Sensors and CAN frames', meta: u('IMU at 100 Hz, wheel speed at 50 Hz') },
  { id: 'edge', title: 'Edge', detail: 'Encoding, end-to-end counters', meta: 'twin.v1 batches' },
  { id: 'bus', title: 'Bus', detail: 'MQTT topics', meta: 'QoS 0 and 1, Last Will' },
  { id: 'twin', title: 'Twin', detail: 'Validation → EKF → rules', meta: 'Runs in a Web Worker' },
  { id: 'ui', title: 'UI', detail: 'React and three.js', meta: 'Measured vs. estimated view' },
] as const;

export const VSS_SIGNALS = [
  ['Vehicle.Speed', 'km/h'],
  ['Vehicle.Acceleration.Longitudinal', 'm/s²'],
  ['Vehicle.AngularVelocity.Yaw', '°/s'],
  ['Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed', 'km/h'],
  ['Vehicle.Chassis.SteeringWheel.Angle', '°'],
  ['Vehicle.Powertrain.Transmission.SelectedGear', 'int8'],
  ['Vehicle.Body.Lights.Brake.IsActive', 'enum'],
  ['Vehicle.Powertrain.TractionBattery.StateOfCharge.Current', '%'],
] as const;

export const TOPICS = [
  ['fleet/{vid}/telemetry/{group}', 'Trip stream, QoS 0 and 1'],
  ['fleet/{vid}/vehiclestatus', 'Snapshots, QoS 1'],
  ['fleet/{vid}/status', 'Retained, Last Will'],
  ['fleet/{vid}/alerts', 'Twin output'],
] as const;
