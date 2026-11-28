import type { CarPose, LampState } from './contracts';
import { VEHICLE } from './vehicleSpec';

export const LAMPS_OFF: LampState = {
  low: false, high: false, drl: false, brake: false, reverse: false,
  indicatorL: false, indicatorR: false, hazard: false,
};

/** A neutral pose at the origin (car parked, hovering). */
export function restPose(overrides: Partial<CarPose> = {}): CarPose {
  return {
    x: 0, z: 0, yaw: 0, hover: VEHICLE.hover,
    heave: 0, pitch: 0, roll: 0,
    wheelLift: [0, 0, 0, 0], wheelSpin: [0, 0, 0, 0],
    steer: 0, steeringWheel: 0,
    lamps: { ...LAMPS_OFF },
    ...overrides,
  };
}
