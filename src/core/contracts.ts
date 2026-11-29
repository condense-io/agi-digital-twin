/**
 * Shared contracts between the simulation core (src/core, src/sim) and the UI / 3D layers.
 * src/core must stay DOM-free and three-free (it runs in a Web Worker and in Node tests).
 *
 * Coordinate frame (three.js convention, Y-up, metres, radians):
 *   car-local : +Z forward, +X left, +Y up (right-handed)
 *   world     : the track lies on the XZ plane; yaw rotates about +Y; yaw 0 faces +Z
 *   pitch     : rotation about car +X; positive = nose DOWN (dive)      — same sign as ISO 8855
 *   roll      : rotation about car +Z; positive = right side DOWN       — same sign as ISO 8855
 *   steer     : positive = turning LEFT;  wheelSpin: positive = rolling FORWARD
 */

export type Gear = 'P' | 'R' | 'N' | 'D';
export type Corner = 'FL' | 'FR' | 'RL' | 'RR';
export const CORNERS: readonly Corner[] = ['FL', 'FR', 'RL', 'RR'] as const;
export type Quad = [number, number, number, number]; // indexed FL, FR, RL, RR

export interface LampState {
  low: boolean;
  high: boolean;
  drl: boolean;
  brake: boolean;
  reverse: boolean;
  indicatorL: boolean; // "is signalling"; the renderer derives the 1.5 Hz blink from sim time
  indicatorR: boolean;
  hazard: boolean;
  /**
   * Optional per-side brake lamp state (additive). On `physical` it follows each lamp's current sense,
   * so a left-lamp open circuit shows brakeL = false while `brake` (any lamp lit) stays true.
   * When absent, both sides follow `brake`.
   */
  brakeL?: boolean;
  brakeR?: boolean;
}

/** Everything needed to pose the car rig for one instant. */
export interface CarPose {
  x: number;
  z: number;
  yaw: number;
  /** Height of the car root above the grid plane (floating "hover" + track elevation), m. */
  hover: number;
  /** Body motion relative to the root (sprung mass). */
  heave: number;
  pitch: number;
  roll: number;
  /** Vertical wheel-centre offset from nominal per corner, m (+ = up, e.g. riding over a bump). */
  wheelLift: Quad;
  /** Cumulative (unwrapped) wheel rotation per corner, rad; renderer wraps it. */
  wheelSpin: Quad;
  /** Mean front road-wheel angle, rad (renderer applies Ackermann). */
  steer: number;
  /** Steering-wheel angle, rad (+ = left). */
  steeringWheel: number;
  lamps: LampState;
}

export type Health = 'NORMAL' | 'PENDING' | 'ALARM' | 'STALE' | 'NO_DATA';
export type Severity = 'low' | 'medium' | 'high';
export type SensorGroup = 'chassis' | 'imu' | 'powertrain' | 'battery' | 'body' | 'gnss' | 'tpms' | 'adas' | 'link';

export interface SensorReading {
  id: string; // e.g. 'ws.fl', 'imu', 'sas', 'tpms.fl', 'gnss', 'bms.mod5', 'lamp.brake_l'
  label: string; // e.g. 'Wheel speed FL'
  group: SensorGroup;
  unit: string;
  measured: number | null; // null = missing / NaN / quarantined
  twin: number | null; // twin estimate (virtual sensor value)
  residual: number | null;
  health: Health;
  virtual: boolean; // twin substitute currently replaces the physical channel
  persist?: { count: number; of: number }; // PENDING progress (e.g. 18/30)
  diagnosis?: 'SENSOR' | 'PROCESS' | 'AMBIGUOUS';
  /** The value as reported, before physical validation (null = nothing reported). */
  raw?: number | null;
  /** 'implausible' = outside validRange (measured is then null); 'missing' = NaN / null / no sample yet. */
  quality?: 'ok' | 'implausible' | 'missing';
  /** Physical limits of the channel, display units. */
  validRange?: [number, number];
  /** Plain-English reason when quality is not 'ok', e.g. "Below the physical minimum of 0 L/min". */
  reason?: string;
}

/**
 * Fixed-order lamp slots. The first eleven are the original set; PARK (park assist / ultrasonic), ADAS (camera /
 * radar streams), SUSP (ride height) and LV (12 V system) were appended with the expanded sensor suite, so the
 * recorded column of every earlier lamp keeps its index.
 */
export type TellTaleId = 'BRK' | 'ABS' | 'ESC' | 'STR' | 'TPMS' | 'HV' | 'BTEMP' | 'BAT' | 'MOT' | 'NET' | 'LAMP' | 'PARK' | 'ADAS' | 'SUSP' | 'LV';
export const TELL_TALES: readonly TellTaleId[] = ['BRK', 'ABS', 'ESC', 'STR', 'TPMS', 'HV', 'BTEMP', 'BAT', 'MOT', 'NET', 'LAMP', 'PARK', 'ADAS', 'SUSP', 'LV'] as const;
export type TellTaleState = 'RED' | 'YELLOW' | 'INFO' | 'OFF' | 'NOT_AVAILABLE';

export type DriveMode = 'PARKED' | 'DRIVING' | 'STOPPED' | 'REVERSING';
export type RoadFeatureKind = 'hump' | 'breaker' | 'pothole' | 'rumble' | 'curve' | 'bay';

export interface RoadFeature {
  kind: RoadFeatureKind;
  s: number; // arc-length position of the feature start along the track, m
  length: number; // along-track length, m
  height: number; // m (negative for potholes)
  side?: 'left' | 'right' | 'both';
  label: string;
}

export interface RoadFeatureAhead {
  kind: RoadFeatureKind;
  distanceM: number;
  heightM: number;
  label: string;
}

/** One instant of the twin, as consumed by the 3D scene and the UI. */
export interface TwinFrame {
  t: number; // simulation time, s
  s: number; // distance along track, m
  /** What the sensors report (each visual DOF bound to one sensor). */
  physical: CarPose;
  /** The twin's estimate (rendered as the cyan ghost). */
  twin: CarPose;
  mode: DriveMode; // derived from the TWIN estimate (never raw sensors), used by the camera director
  gear: Gear;
  speedKmh: number; // twin-estimated speed (signed: negative when reversing)
  accel: { long: number; lat: number; vert: number }; // m/s²
  yawRateDps: number;
  steeringWheelDeg: number;
  brakeBar: number;
  /**
   * soc: BMS state of charge as a fraction 0..1; packV: V; packA: A with the pack_model.py sign
   * (I > 0 = CHARGING, < 0 = discharging); powerKw: > 0 = discharging (traction), < 0 = regen; tMaxC: °C.
   */
  battery: { soc: number; packV: number; packA: number; powerKw: number; tMaxC: number };
  sensors: SensorReading[];
  tellTales: Record<TellTaleId, TellTaleState>;
  nextFeature: RoadFeatureAhead | null;
}

export type TwinEventKind = 'rule' | 'fault' | 'gap' | 'feature' | 'mode' | 'validation';
export interface TwinEvent {
  t: number;
  kind: TwinEventKind;
  id: string; // rule id / fault id / sensor id
  from?: string;
  to?: string;
  severity?: Severity;
  message: string;
}

export type FaultKind =
  | 'zero'
  | 'stuck'
  | 'dropout'
  | 'spike'
  | 'bias'
  | 'drift'
  | 'noiseBurst'
  | 'nan'
  | 'defaultValue'
  | 'dirStuck'
  | 'open'
  | 'latency'
  | 'offline';

export interface FaultSpec {
  id: string;
  target: string; // sensor id, e.g. 'ws.fl'
  kind: FaultKind;
  atS: number; // onset, sim seconds
  durationS?: number; // omitted = until cleared
  params?: Record<string, number | string | boolean>;
}

/**
 * A physical obstacle the ultrasonic / radar sensors can see (additive): an upright box in world space.
 * Its local +Z is `yaw` (same convention as the car), `width` runs across it (local X), `depth` along it.
 */
export interface ObstacleGeometry {
  id: string;
  kind: 'wall' | 'target' | 'car';
  label: string;
  x: number;
  z: number;
  yaw: number;
  width: number;
  depth: number;
  height: number;
}

/** A map-known roadside radar landmark (post, sign, parked car), world XZ. */
export interface LandmarkGeometry {
  x: number;
  z: number;
  kind: 'post' | 'sign' | 'car';
}

/** Track geometry for rendering the cyber "data highway". */
export interface TrackGeometry {
  /** Centre-line samples every `step` metres: x, y(elevation), z triplets. */
  points: Float32Array;
  /** Unit heading at each sample (yaw, rad). */
  yaw: Float32Array;
  step: number;
  length: number;
  halfWidth: number;
  closed: boolean;
  features: RoadFeature[];
  /** Obstacles seen by the parking sensors and the radar (back wall, soft target…), when the scenario has any. */
  obstacles?: ObstacleGeometry[];
  /** Map-known roadside landmarks counted by the front radar. */
  landmarks?: LandmarkGeometry[];
}

export interface ScenarioInfo {
  id: string;
  title: string;
  description: string;
  durationS: number;
}

/**
 * The single time owner. The 3D render loop calls tick(dt) once per frame (in exactly one place);
 * UI widgets read current() via a throttled subscription. Implementations may compute ahead in a worker.
 */
/** Options for SimController.load (additive; controllers that cannot honour an option ignore it). */
export interface LoadOptions {
  /** Run the scenario's scripted faults (default true). Story base drives load with false. */
  scripted?: boolean;
}

export interface SimController {
  readonly scenarios: ScenarioInfo[];
  readonly scenarioId: string | null;
  readonly seed: number;
  load(scenarioId: string, seed?: number, opts?: LoadOptions): Promise<void>;
  play(): void;
  pause(): void;
  readonly playing: boolean;
  setRate(rate: number): void; // 0.25 … 16
  readonly rate: number;
  seek(t: number): void;
  readonly duration: number;
  readonly time: number;
  inject(fault: FaultSpec): void;
  clearFaults(): void;
  readonly faults: FaultSpec[];
  /** Advance the playhead by dtWall × rate (if playing) and return the interpolated frame. */
  tick(dtWall: number): TwinFrame | null;
  current(): TwinFrame | null;
  readonly track: TrackGeometry | null;
  readonly events: TwinEvent[];
  /** Notifies on load / play / pause / seek / rate / inject and at ≤10 Hz while playing. */
  subscribe(fn: () => void): () => void;
  dispose(): void;
}
