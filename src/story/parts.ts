/**
 * Part catalogue: every PartId with its name, subsystem and 3D anchor on the Q1 (car-local metres: +X left, +Y up,
 * +Z forward, origin on the ground at mid-wheelbase; right-hand drive, so the driver sits at −X). `sensor` is the
 * nearest SENSOR_ANCHORS key: other vehicle models follow it (src/three/car/partAnchor.ts), and selecting it frames
 * the camera on the part.
 * one and says so in their report.
 */
import type { PartId } from './contracts';

export interface PartInfo {
  id: PartId;
  /** sentence case, at most 32 characters */
  name: string;
  subsystem: 'hv-battery' | 'thermal' | 'drive-unit' | 'low-voltage' | 'charging' | 'network' | 'adas' | 'body' | 'chassis';
  /** Q1 car-local anchor, m */
  anchor: readonly [number, number, number];
  /** nearest sensor anchor key (SENSOR_ANCHORS) */
  sensor: string;
}

const P = (id: PartId, name: string, subsystem: PartInfo['subsystem'], anchor: [number, number, number], sensor: string): PartInfo => ({ id, name, subsystem, anchor, sensor });

export const PARTS: Readonly<Record<PartId, PartInfo>> = {
  'hv-battery': P('hv-battery', 'High-voltage battery pack', 'hv-battery', [0, 0.27, 0.15], 'bms.mod5'),
  'battery-module-5': P('battery-module-5', 'Battery module 5', 'hv-battery', [-0.22, 0.27, -0.35], 'bms.mod5'),
  'battery-enclosure': P('battery-enclosure', 'Battery enclosure', 'hv-battery', [0, 0.16, 0.1], 'bms.mod5'),
  'bms-controller': P('bms-controller', 'Battery energy control module', 'hv-battery', [0.12, 0.36, 0.78], 'bms.vmin'),
  'contactor-positive': P('contactor-positive', 'Positive main contactor', 'hv-battery', [0.2, 0.33, 1.0], 'bms.pack'),
  'contactor-negative': P('contactor-negative', 'Negative main contactor', 'hv-battery', [-0.2, 0.33, 1.0], 'hv.iso'),
  'battery-coolant-pump': P('battery-coolant-pump', 'Battery coolant pump', 'thermal', [-0.32, 0.27, 1.06], 'cool.pump'),
  'battery-coolant-loop': P('battery-coolant-loop', 'Battery coolant loop', 'thermal', [0.31, 0.2, 0.86], 'cool.tin'),
  radiator: P('radiator', 'Front radiator', 'thermal', [0, 0.5, 1.9], 'amb.temp'),
  inverter: P('inverter', 'Traction inverter', 'drive-unit', [0.25, 0.62, 1.45], 'inv.temp'),
  'drive-motor': P('drive-motor', 'Drive motor', 'drive-unit', [0, 0.45, 1.3], 'motor.temp'),
  'motor-mount': P('motor-mount', 'Motor mount', 'chassis', [0, 0.36, 1.12], 'motor'),
  'drive-coolant-pump': P('drive-coolant-pump', 'Drive-unit coolant pump', 'thermal', [-0.3, 0.52, 1.62], 'inv.temp'),
  'dcdc-converter': P('dcdc-converter', 'DC/DC converter', 'low-voltage', [-0.1, 0.6, 1.55], 'lv.batt'),
  'lv-battery': P('lv-battery', '12 V battery', 'low-voltage', [0.42, 0.66, 1.62], 'lv.batt'),
  'onboard-charger': P('onboard-charger', 'On-board charger', 'charging', [0.3, 0.45, -1.4], 'lamp.brake_l'),
  'charge-port': P('charge-port', 'Charge port', 'charging', [0.88, 0.85, -1.45], 'lamp.brake_l'),
  'obd-port': P('obd-port', 'OBD-II diagnostic port', 'network', [-0.45, 0.55, 0.75], 'pedal.brk'),
  'central-gateway': P('central-gateway', 'Central gateway', 'network', [0, 0.8, 0.85], 'sas'),
  tcu: P('tcu', 'Telematics control unit', 'network', [0, 1.5, -0.8], 'gnss'),
  'front-camera': P('front-camera', 'Front camera', 'adas', [0, 1.42, 0.55], 'camera.fc'),
  'front-radar': P('front-radar', 'Front radar', 'adas', [0, 0.55, 2.0], 'radar.tgt'),
  'instrument-cluster': P('instrument-cluster', 'Instrument cluster', 'body', [-0.37, 1.0, 0.55], 'sas'),
  hvac: P('hvac', 'Cabin climate unit', 'body', [0, 0.85, 1.1], 'amb.temp'),
  'brake-system': P('brake-system', 'Brake system', 'chassis', [-0.35, 0.7, 1.55], 'brake'),
  'suspension-fl': P('suspension-fl', 'Front-left suspension', 'chassis', [0.43, 0.39, 1.13], 'rh.fl'),
  'suspension-fr': P('suspension-fr', 'Front-right suspension', 'chassis', [-0.43, 0.39, 1.13], 'rh.fr'),
  'suspension-rl': P('suspension-rl', 'Rear-left suspension', 'chassis', [0.43, 0.39, -1.13], 'rh.rl'),
  'suspension-rr': P('suspension-rr', 'Rear-right suspension', 'chassis', [-0.43, 0.39, -1.13], 'rh.rr'),
};

export const PART_IDS = Object.keys(PARTS) as PartId[];

export const isPartId = (v: string): v is PartId => Object.prototype.hasOwnProperty.call(PARTS, v);
