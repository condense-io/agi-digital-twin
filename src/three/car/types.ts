import type * as THREE from 'three';

/**
 * Public rig contract shared by every vehicle model (procedural "q1", GLB "concept", …).
 * Car-local frame: +Z forward, +X left, +Y up, metres; origin on the ground at mid-wheelbase.
 */

export type Vec3 = [number, number, number];
export type CarVariant = 'physical' | 'ghost';
export type CarModelId = 'q1' | 'concept';

export interface CarHardpoints {
  /** Wheel-centre positions at nominal ride (car-local), FL, FR, RL, RR. */
  wheelCenters: [Vec3, Vec3, Vec3, Vec3];
  /** Steered-axle track, m (Ackermann split). */
  track: number;
  wheelbase: number;
  /** Rendered tyre radius, m (spin is scaled so the tyre surface speed matches the simulated speed). */
  wheelRadius: number;
}

export interface CarCabin {
  /** Camera point for the driver view (body space). */
  eye: Vec3;
  /** A point on the windshield and its outward unit normal (body space), for the fly-through. */
  windshieldCenter: Vec3;
  windshieldNormal: Vec3;
  /** Empty on the body where the instrument-cluster quad goes; its +Z axis faces the eye. */
  clusterMount: THREE.Object3D;
}

export interface CarRig {
  /** Which vehicle model produced this rig (additive; absent on rigs built before models existed). */
  model: CarModelId;
  variant: CarVariant;
  root: THREE.Group;
  body: THREE.Group;
  carriers: THREE.Group[];
  steerPivots: THREE.Group[];
  spinPivots: THREE.Group[];
  /** Rotates about its local Z (the column), + = clockwise seen from the driver; applyPose writes −angle. */
  steeringWheel: THREE.Group;
  /** The glass (windshield included): its material opacity drives the cabin fade. */
  greenhouse: THREE.Mesh;
  /**
   * One handle per battery module (index 0 = module 1). Its material's emissive/emissiveIntensity and its
   * position are live: the merged module mesh reads them every frame.
   */
  modules: THREE.Mesh[];
  /** Per-sensor pod handles (same live-material contract as `modules`). */
  sensorPods: Record<string, THREE.Object3D>;
  hardpoints: CarHardpoints;
  /** Car-local sensor anchors for this model, keyed like SENSOR_ANCHORS (+ sub-channels such as imu.ay). */
  anchors: Record<string, Vec3>;
  cabin: CarCabin;
  /** 0 = opaque paint, 1 = see-through shell (interior, battery, suspension visible). */
  setXray(v: number): void;
  dispose(): void;
}
