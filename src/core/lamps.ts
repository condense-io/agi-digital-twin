/**
 * Warning lamps and the sensors that feed them: the ONE mapping the twin evaluates (twin.ts, every tick) and the
 * UI explains (lamp popovers, the alarm filter, hotspot highlighting). Lamp order is TELL_TALES (contracts.ts).
 *
 * A lamp lights amber when one of its channels is in ALARM or STALE; red when the alarm is a real (PROCESS)
 * fault on a `redOnProcess` lamp or on a high-severity channel of a `redOnHigh` lamp; NOT AVAILABLE when every
 * channel and its stream group has gone quiet. The network lamp watches message timeouts on every channel.
 */
import type { TellTaleId } from './contracts';
import { RIDE_HEIGHT_IDS, SENSOR_IDS, USS_IDS } from './sensors';

export interface LampSource {
  /** Sensor ids whose health drives the lamp. */
  ids: readonly string[];
  /** An alarm diagnosed PROCESS (the vehicle really is doing it) lights the lamp red. */
  redOnProcess?: boolean;
  /** An alarm on a high-severity channel lights the lamp red. */
  redOnHigh?: boolean;
  /** Lights only on message timeouts (a STALE channel), never on a residual alarm: the vehicle-network lamp. */
  timeouts?: boolean;
  /** What the lamp watches, in one line (the popover's subtitle). */
  watches: string;
}

export const LAMP_SOURCES: Readonly<Record<TellTaleId, LampSource>> = {
  BRK: { ids: ['brake', 'pedal.brk'], redOnHigh: true, watches: 'Brake line pressure against the force balance; the pedal switch against the pressure.' },
  ABS: { ids: ['ws.fl', 'ws.fr', 'ws.rl', 'ws.rr'], watches: 'Each wheel speed against the median of the other wheels and the motor.' },
  ESC: { ids: ['imu', 'imu.ay', 'imu.gz', 'sas'], watches: 'IMU accelerations and yaw rate, and the steering angle, against wheel speeds, map and force balance.' },
  STR: { ids: ['sas'], watches: 'Steering angle against yaw rate, rear-wheel speeds and the map (two out of three).' },
  TPMS: { ids: ['tpms.fl', 'tpms.fr', 'tpms.rl', 'tpms.rr'], redOnProcess: true, watches: 'Tyre pressures against temperature and each tyre’s rolling radius.' },
  HV: { ids: ['bms.pack', 'hv.iso'], redOnProcess: true, watches: 'Pack current against the power balance; isolation resistance against its temperature model.' },
  BTEMP: {
    ids: ['bms.mod5', 'cool.tin', 'cool.flow', 'cool.pump'],
    redOnProcess: true,
    watches: 'Module and coolant temperatures against thermal models; coolant flow against pump duty × pump curve.',
  },
  BAT: { ids: ['bms.vmin', 'bms.vmax'], watches: 'Lowest and highest cell voltage against the mean cell and the learned spread.' },
  MOT: { ids: ['motor', 'pedal.acc', 'motor.temp', 'inv.temp'], watches: 'Motor speed, pedal request and drive-unit temperatures against wheels, torque and thermal models.' },
  NET: { ids: SENSOR_IDS, timeouts: true, watches: 'Message timeouts on every channel: a signal that stops arriving.' },
  LAMP: { ids: ['lamp.brake_l', 'lamp.brake_r'], watches: 'Brake-lamp current sense against the body controller’s lamp command.' },
  PARK: { ids: USS_IDS, watches: 'Each parking sensor against its neighbours’ echo and the vehicle’s own motion.' },
  ADAS: { ids: ['camera.fc', 'radar.tgt'], watches: 'Camera frame clock and radar target list against the frame rate and the map.' },
  SUSP: { ids: RIDE_HEIGHT_IDS, watches: 'Each corner’s suspension travel against the ride model, the other corners and the IMU.' },
  LV: { ids: ['lv.batt'], watches: '12 V rail against the DC-DC set point and the known electrical loads.' },
};

/** Exposed channels that feed no alarm lamp (they still alarm in the panels, and time out on NET). */
export const NO_LAMP_SENSORS: readonly string[] = ['gnss', 'amb.temp'];

/** The alarm lamps a channel feeds (the timeout-only network lamp is left out: it watches every channel). */
export function lampsOfSensor(id: string): TellTaleId[] {
  return (Object.keys(LAMP_SOURCES) as TellTaleId[]).filter((l) => !LAMP_SOURCES[l].timeouts && LAMP_SOURCES[l].ids.includes(id));
}
